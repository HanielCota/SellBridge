import { UnrecoverableError } from "bullmq";
import { eq } from "drizzle-orm";
import { schema } from "@sellbridge/database";
import { marketplaceError, type MarketplaceConnector } from "@sellbridge/marketplaces";
import { unavailableMessage } from "@sellbridge/shared/catalog-availability";
import { STORE_SUPPLIER_CHANGED_MESSAGE } from "@sellbridge/shared/store-supplier";
import {
  completeListingAiDraft,
  failListingAiDraft,
  saveShopeeProductCategory,
} from "@sellbridge/database/repositories";
import { PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS } from "@sellbridge/shared/listing-ai";
import { CLOSED_LISTING_REASON } from "@sellbridge/shared/listing-rules";
import { logger } from "@sellbridge/shared/logger";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTestProduct,
  createTestStore,
  createTestTarget,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { AI_COVER_WAITING_REASON } from "./listing-ai-cover.ts";
import { createPublishListingProcessor, type PublishDependencies } from "./publish-listing.ts";

const persistence = vi.hoisted(() => ({ failNextPublishedSave: false }));

vi.mock("@sellbridge/database/repositories", async (importOriginal) => {
  const original = await importOriginal<typeof import("@sellbridge/database/repositories")>();
  return {
    ...original,
    markTargetPublished: async (...args: Parameters<typeof original.markTargetPublished>) => {
      if (persistence.failNextPublishedSave) {
        persistence.failNextPublishedSave = false;
        throw new Error("Connection terminated unexpectedly");
      }
      return original.markTargetPublished(...args);
    },
  };
});

const environment = createWorkerTestEnvironment();
const { database } = environment;
const mockConnector = environment.connectors.mock;
const publishProduct = vi.fn<MarketplaceConnector["publishProduct"]>(async (credentials, input) =>
  mockConnector.publishProduct(credentials, input),
);
const updateStockPrice = vi.fn<MarketplaceConnector["updateStockPrice"]>(
  async (credentials, update) => mockConnector.updateStockPrice(credentials, update),
);
const publishDependencies: PublishDependencies = {
  ...environment,
  connectors: {
    ...environment.connectors,
    mock: { ...environment.connectors.mock, publishProduct, updateStockPrice },
  },
  acquireRateLimit: async () => {},
  safetyUnits: 0,
  showcaseUnits: 0,
};
const processPublish = createPublishListingProcessor(publishDependencies);

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
let tenantIds: string[] = [];
const extraCatalogs: { cleanup: () => Promise<void> }[] = [];
let connectedStoreId = "";
let disconnectedStoreId = "";

async function createTarget(title: string, storeId = connectedStoreId) {
  const tenantId = tenants.first;
  const targetId = await createTestTarget(database, {
    tenantId,
    productId: catalog.productId,
    storeId,
    title,
  });
  return { tenantId, targetId };
}

async function targetRow(targetId: string) {
  const row = await database.query.listingTargets.findFirst({
    where: eq(schema.listingTargets.id, targetId),
  });
  if (!row) {
    throw new Error("destino não encontrado");
  }
  return row;
}

async function productOfTarget(targetId: string) {
  const [row] = await database
    .select({ productId: schema.listings.supplierProductId })
    .from(schema.listingTargets)
    .innerJoin(schema.listings, eq(schema.listings.id, schema.listingTargets.listingId))
    .where(eq(schema.listingTargets.id, targetId));
  if (!row) {
    throw new Error("produto do destino não encontrado");
  }
  return row.productId;
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 2);
  tenantIds = tenants.ids;
  catalog = await createTestProduct(database, { sku: "W-1", title: "Produto worker", stock: 7 });
  connectedStoreId = (await createTestStore(environment, tenants.first, "connected")).id;
  disconnectedStoreId = (await createTestStore(environment, tenants.first, "disconnected")).id;
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  for (const extra of extraCatalogs) {
    await extra.cleanup();
  }
  await database.$client.end();
});

describe("publish-listing processor", () => {
  it("holds a publication whose AI cover failed and publishes it once a later pass makes it", async () => {
    const { tenantId, targetId } = await createTarget("Produto esperando a capa da IA");
    await database
      .update(schema.supplierProducts)
      .set({ imageUrls: ["https://media.example.com/capa.png"] })
      .where(eq(schema.supplierProducts.id, await productOfTarget(targetId)));
    const runDraft = vi.fn<(draftId: string) => Promise<void>>(async (draftId) => {
      await failListingAiDraft(database, draftId, { reason: "out_of_credit" });
    });
    let now = new Date();
    const publish = createPublishListingProcessor({
      ...publishDependencies,
      aiCover: { database, appUrl: "https://app.example.com", runDraft, now: () => now },
    });
    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    const warnLog = vi.spyOn(logger, "warn");
    publishProduct.mockClear();

    try {
      const first = await publish(job);
      const second = await publish(job);

      expect([first, second]).toEqual(["waiting_for_cover", "waiting_for_cover"]);
      expect(await targetRow(targetId)).toMatchObject({
        status: "pending",
        errorReason: AI_COVER_WAITING_REASON,
      });
      expect(publishProduct).not.toHaveBeenCalled();
      expect(runDraft).toHaveBeenCalledTimes(1);
      const waitingLogs = warnLog.mock.calls.filter(
        ([event]) => event === "listing_ai.cover_waiting",
      );
      expect(waitingLogs).toEqual([
        [
          "listing_ai.cover_waiting",
          expect.objectContaining({ listingTargetId: targetId, cause: "out_of_credit" }),
        ],
      ]);
    } finally {
      warnLog.mockRestore();
    }

    runDraft.mockImplementation(async (draftId) => {
      await completeListingAiDraft(database, draftId, {
        image: Buffer.from([1]),
        imageMimeType: "image/png",
      });
    });
    now = new Date(Date.now() + PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS + 1);

    await expect(publish(job)).resolves.toBe("published");
    expect(publishProduct.mock.lastCall?.[1].imageUrls[0]).toMatch(/fotos-ia/);
  });

  it("never publishes a closed listing, not even one a site on the old version requeued", async () => {
    const { tenantId, targetId } = await createTarget("Produto encerrado");
    await database
      .update(schema.listingTargets)
      .set({ status: "pending", errorReason: null, closedAt: new Date() })
      .where(eq(schema.listingTargets.id, targetId));
    const runDraft = vi.fn<(draftId: string) => Promise<void>>();
    const publish = createPublishListingProcessor({
      ...publishDependencies,
      aiCover: { database, appUrl: "https://app.example.com", runDraft },
    });
    publishProduct.mockClear();

    await expect(
      publish({ data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 }),
    ).resolves.toBe("not_pending");

    expect(runDraft).not.toHaveBeenCalled();
    expect(publishProduct).not.toHaveBeenCalled();
    expect(await targetRow(targetId)).toMatchObject({
      status: "error",
      errorReason: CLOSED_LISTING_REASON,
    });
  });

  it("sends the gallery the reseller picked with AI photos", async () => {
    const { tenantId, targetId } = await createTarget("Produto com foto da IA");
    const gallery = [
      "https://app.example.com/api/publicacao/fotos-ia/capa",
      "https://example.com/2.png",
    ];
    const [target] = await database
      .select({ listingId: schema.listingTargets.listingId })
      .from(schema.listingTargets)
      .where(eq(schema.listingTargets.id, targetId));
    await database
      .update(schema.listings)
      .set({ imageUrls: gallery })
      .where(eq(schema.listings.id, target?.listingId ?? ""));

    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    await expect(processPublish(job)).resolves.toBe("published");

    expect(publishProduct.mock.lastCall?.[1].imageUrls).toEqual(gallery);
  });

  it("publishes and is idempotent on re-run", async () => {
    const { tenantId, targetId } = await createTarget("Camiseta básica de algodão");
    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    expect(await processPublish(job)).toBe("published");
    const first = await targetRow(targetId);
    expect(first).toMatchObject({ status: "published", attempts: 1, errorReason: null });
    expect(first.externalId).toMatch(/^MOCK-ITEM-/);

    expect(await processPublish(job)).toBe("already_published");
    expect((await targetRow(targetId)).attempts).toBe(1);
  });

  it("sends a grid combination under its family's name and a plain product without one", async () => {
    const plain = await createTarget("Produto simples sem grade");
    const combination = await createTarget("Tênis Casual - Preto 38");
    const productId = await productOfTarget(combination.targetId);
    const [product] = await database
      .select({ supplierId: schema.supplierProducts.supplierId })
      .from(schema.supplierProducts)
      .where(eq(schema.supplierProducts.id, productId));
    const [model] = await database
      .insert(schema.productModels)
      .values({ supplierId: product?.supplierId ?? "", code: `W-${Date.now()}`, title: "Tênis" })
      .returning({ id: schema.productModels.id });
    const [family] = await database
      .insert(schema.listingFamilies)
      .values({ tenantId: combination.tenantId, modelId: model?.id ?? "", name: "Tênis Casual" })
      .returning({ id: schema.listingFamilies.id });
    const [target] = await database
      .select({ listingId: schema.listingTargets.listingId })
      .from(schema.listingTargets)
      .where(eq(schema.listingTargets.id, combination.targetId));
    await database
      .update(schema.listings)
      .set({ familyId: family?.id ?? null })
      .where(eq(schema.listings.id, target?.listingId ?? ""));
    publishProduct.mockClear();

    for (const { tenantId, targetId } of [plain, combination]) {
      await processPublish({
        data: { tenantId, listingTargetId: targetId },
        attemptsMade: 0,
        maxAttempts: 5,
      });
    }

    expect(publishProduct.mock.calls.map(([, input]) => input.familyName)).toEqual([
      null,
      "Tênis Casual",
    ]);
  });

  it("keeps the listing live and records a description the marketplace refused", async () => {
    const { tenantId, targetId } = await createTarget("Camiseta lisa [sem descricao]");
    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    expect(await processPublish(job)).toBe("published");
    const row = await targetRow(targetId);
    expect(row).toMatchObject({ status: "published", errorReason: null, descriptionAttempts: 0 });
    expect(row.descriptionError).toMatch(/descrição/);
    expect(row.descriptionFailedAt).not.toBeNull();
  });

  it("marks permanent rejections as error without retrying", async () => {
    const { tenantId, targetId } = await createTarget("Produto proibido [falha]");
    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    await expect(processPublish(job)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await targetRow(targetId)).toMatchObject({
      status: "error",
      errorReason: "Anúncio recusado: o título contém termos não permitidos",
      errorFixedBy: "title",
    });
  });

  it("records that the supplier has to act on a refusal of the product's data", async () => {
    const { tenantId, targetId } = await createTarget("Batom matte [sem-marca]");
    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };

    await expect(processPublish(job)).rejects.toBeInstanceOf(UnrecoverableError);

    expect(await targetRow(targetId)).toMatchObject({
      status: "error",
      errorReason: "Falta no cadastro do fornecedor: Marca.",
      errorFixedBy: "supplier",
    });
  });

  it("keeps temporary failures pending until the last attempt", async () => {
    const { tenantId, targetId } = await createTarget("Produto com marketplace [instavel]");
    const data = { tenantId, listingTargetId: targetId };

    const firstAttempt = processPublish({ data, attemptsMade: 0, maxAttempts: 3 });
    await expect(firstAttempt).rejects.not.toBeInstanceOf(UnrecoverableError);
    expect(await targetRow(targetId)).toMatchObject({
      status: "pending",
      errorReason: "Marketplace indisponível no momento",
    });

    await expect(processPublish({ data, attemptsMade: 2, maxAttempts: 3 })).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(await targetRow(targetId)).toMatchObject({ status: "error", attempts: 2 });
  });

  it("fails when the destination store is disconnected", async () => {
    const { tenantId, targetId } = await createTarget(
      "Produto para loja desconectada",
      disconnectedStoreId,
    );
    await expect(
      processPublish({
        data: { tenantId, listingTargetId: targetId },
        attemptsMade: 0,
        maxAttempts: 5,
      }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await targetRow(targetId)).errorReason).toContain("desconectada");
  });

  it("does not process a publication of another tenant", async () => {
    const { targetId } = await createTarget("Produto de outro tenant aqui");
    const [, otherTenant] = tenantIds;
    await expect(
      processPublish({
        data: { tenantId: otherTenant, listingTargetId: targetId },
        attemptsMade: 0,
        maxAttempts: 5,
      }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await targetRow(targetId)).status).toBe("pending");
  });

  it("leaves a target alone while another job is publishing it", async () => {
    const { tenantId, targetId } = await createTarget("Produto já em publicação");
    await database
      .update(schema.listingTargets)
      .set({ status: "publishing" })
      .where(eq(schema.listingTargets.id, targetId));
    publishProduct.mockClear();

    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    expect(await processPublish(job)).toBe("not_pending");
    expect(publishProduct).not.toHaveBeenCalled();
    expect(await targetRow(targetId)).toMatchObject({ status: "publishing", attempts: 0 });
  });

  it("does not publish twice when the result cannot be saved", async () => {
    const { tenantId, targetId } = await createTarget("Produto salvo com falha no banco");
    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    publishProduct.mockClear();
    persistence.failNextPublishedSave = true;

    await expect(processPublish(job)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await processPublish({ ...job, attemptsMade: 1 })).toBe("not_pending");
    expect(publishProduct).toHaveBeenCalledTimes(1);
    expect(await targetRow(targetId)).toMatchObject({ status: "publishing", attempts: 1 });
  });

  it("sends the packed weight shipping is priced on, not only the product's own", async () => {
    // Before the target: each target lists its own copy of the fixture product.
    await database
      .update(schema.supplierProducts)
      .set({
        mercadoLivreAttributes: { SELLER_PACKAGE_WEIGHT: "1300 g" },
        fiscal: { netWeightGrams: 900 },
      })
      .where(eq(schema.supplierProducts.id, catalog.productId));
    const { tenantId, targetId } = await createTarget("Peso do pacote");
    await database
      .update(schema.supplierProducts)
      .set({ mercadoLivreAttributes: {}, fiscal: {} })
      .where(eq(schema.supplierProducts.id, catalog.productId));
    publishProduct.mockClear();

    await processPublish({
      data: { tenantId, listingTargetId: targetId },
      attemptsMade: 0,
      maxAttempts: 5,
    });

    expect(publishProduct.mock.calls.map(([, input]) => input.packageWeightGrams)).toEqual([1300]);
  });

  it("sends the colour a Bling variation names when its sheet has none", async () => {
    await database
      .update(schema.supplierProducts)
      .set({
        title: "BABUCHE NUVEM Cor:MARINHO;Tamanho:33/34",
        mercadoLivreAttributes: { BRAND: "Nuvem" },
      })
      .where(eq(schema.supplierProducts.id, catalog.productId));
    const { tenantId, targetId } = await createTarget("Babuche Nuvem");
    await database
      .update(schema.supplierProducts)
      .set({ title: "Produto worker", mercadoLivreAttributes: {} })
      .where(eq(schema.supplierProducts.id, catalog.productId));
    publishProduct.mockClear();

    await processPublish({
      data: { tenantId, listingTargetId: targetId },
      attemptsMade: 0,
      maxAttempts: 5,
    });

    expect(
      publishProduct.mock.calls.map(([, input]) => input.mercadoLivreAttributes?.COLOR),
    ).toEqual(["MARINHO"]);
  });

  it("keeps the colour the supplier filled over the one in the name", async () => {
    await database
      .update(schema.supplierProducts)
      .set({
        title: "BABUCHE NUVEM Cor:MARINHO;Tamanho:33/34",
        mercadoLivreAttributes: { BRAND: "Nuvem", COLOR: "Azul-marinho" },
      })
      .where(eq(schema.supplierProducts.id, catalog.productId));
    const { tenantId, targetId } = await createTarget("Babuche Nuvem");
    await database
      .update(schema.supplierProducts)
      .set({ title: "Produto worker", mercadoLivreAttributes: {} })
      .where(eq(schema.supplierProducts.id, catalog.productId));
    publishProduct.mockClear();

    await processPublish({
      data: { tenantId, listingTargetId: targetId },
      attemptsMade: 0,
      maxAttempts: 5,
    });

    expect(
      publishProduct.mock.calls.map(([, input]) => input.mercadoLivreAttributes?.COLOR),
    ).toEqual(["Azul-marinho"]);
  });

  it("sends the colour and size the reseller confirmed over the colour in the name", async () => {
    await database
      .update(schema.supplierProducts)
      .set({
        title: "BABUCHE NUVEM Cor:MARINHO;Tamanho:33/34",
        mercadoLivreAttributes: { BRAND: "Nuvem" },
      })
      .where(eq(schema.supplierProducts.id, catalog.productId));
    const { tenantId, targetId } = await createTarget("Babuche Nuvem");
    await database
      .update(schema.supplierProducts)
      .set({ title: "Produto worker", mercadoLivreAttributes: {} })
      .where(eq(schema.supplierProducts.id, catalog.productId));
    const [target] = await database
      .select({ listingId: schema.listingTargets.listingId })
      .from(schema.listingTargets)
      .where(eq(schema.listingTargets.id, targetId));
    await database
      .update(schema.listings)
      .set({ variantColor: "Azul-marinho", variantSize: "33/34" })
      .where(eq(schema.listings.id, target?.listingId ?? ""));
    publishProduct.mockClear();

    await processPublish({
      data: { tenantId, listingTargetId: targetId },
      attemptsMade: 0,
      maxAttempts: 5,
    });

    expect(
      publishProduct.mock.calls.map(([, input]) => ({
        color: input.mercadoLivreAttributes?.COLOR,
        size: input.mercadoLivreAttributes?.SIZE,
      })),
    ).toEqual([{ color: "Azul-marinho", size: "33/34" }]);
  });

  it("sends the reseller's Shopee answers with the publication", async () => {
    const { tenantId, targetId } = await createTarget("Luminária de mesa");
    const [target] = await database
      .select({ listingId: schema.listingTargets.listingId })
      .from(schema.listingTargets)
      .where(eq(schema.listingTargets.id, targetId));
    const answers = [{ attributeId: 41, valueId: 501, text: null }];
    await database
      .update(schema.listings)
      .set({ shopeeAttributeAnswers: answers })
      .where(eq(schema.listings.id, target?.listingId ?? ""));
    publishProduct.mockClear();

    await processPublish({
      data: { tenantId, listingTargetId: targetId },
      attemptsMade: 0,
      maxAttempts: 5,
    });

    expect(publishProduct.mock.calls.map(([, input]) => input.shopeeAttributeAnswers)).toEqual([
      answers,
    ]);
  });

  it("sends the Shopee category the reseller picked for the product, and only hers", async () => {
    const { tenantId, targetId } = await createTarget("Produto sem categoria sugerida");
    const supplierProductId = await productOfTarget(targetId);
    const [, otherTenantId] = tenants.ids;
    if (otherTenantId === undefined) {
      throw new Error("second test tenant missing");
    }
    await saveShopeeProductCategory(database, otherTenantId, { supplierProductId, categoryId: 7 });
    await saveShopeeProductCategory(database, tenantId, { supplierProductId, categoryId: 100_021 });
    publishProduct.mockClear();

    await processPublish({
      data: { tenantId, listingTargetId: targetId },
      attemptsMade: 0,
      maxAttempts: 5,
    });

    expect(publishProduct.mock.calls.map(([, input]) => input.shopeeCategoryId)).toEqual([100_021]);
  });

  it("persists the remote creation guard and retains it across manual reprocessing", async () => {
    // Before the target: each target lists its own copy of the fixture product.
    await database
      .update(schema.supplierProducts)
      .set({
        mercadoLivreAttributes: { BRAND: "Acme", MODEL: "A1" },
        mercadoLivreCategoryId: "MLB7022",
        warrantyType: "seller",
        warrantyDays: 90,
        videoUrl: "https://youtu.be/abc123DEF45",
      })
      .where(eq(schema.supplierProducts.id, catalog.productId));
    const { tenantId, targetId } = await createTarget("Criação remota com resposta perdida");
    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    publishProduct.mockImplementationOnce(async (_credentials, input, options) => {
      expect(options?.creationStartedAt).toBeNull();
      expect(input.mercadoLivreAttributes).toEqual({ BRAND: "Acme", MODEL: "A1" });
      expect(input.mercadoLivreCategoryId).toBe("MLB7022");
      expect(input.saleTerms).toEqual({
        warrantyType: "seller",
        warrantyDays: 90,
        madeToOrderDays: null,
      });
      expect(input.videoId).toBe("abc123DEF45");
      await options?.beforeCreate();
      expect((await targetRow(targetId)).creationStartedAt).toBeInstanceOf(Date);
      throw marketplaceError("remote response lost", { retryable: false });
    });
    await expect(processPublish(job)).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await targetRow(targetId)).creationStartedAt).toBeInstanceOf(Date);
    await database
      .update(schema.listingTargets)
      .set({ status: "pending" })
      .where(eq(schema.listingTargets.id, targetId));
    publishProduct.mockImplementationOnce(async (_credentials, _input, options) => {
      expect(options?.creationStartedAt).toBeInstanceOf(Date);
      return { externalId: "MLB-recovered", externalUrl: null, recovered: true };
    });
    updateStockPrice.mockClear();

    expect(await processPublish(job)).toBe("published");
    expect((await targetRow(targetId)).externalId).toBe("MLB-recovered");
    expect(updateStockPrice).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ externalId: "MLB-recovered", stock: 7, priceCents: 4990 }),
    );
  });

  it("clears the guard when reprocessing confirms the item never landed", async () => {
    const { tenantId, targetId } = await createTarget("Criação que nunca chegou ao marketplace");
    const startedAt = new Date(Date.now() - 15 * 60_000);
    await database
      .update(schema.listingTargets)
      .set({ creationStartedAt: startedAt })
      .where(eq(schema.listingTargets.id, targetId));
    publishProduct.mockImplementationOnce(async (_credentials, _input, options) => {
      expect(options?.creationStartedAt).toEqual(startedAt);
      await options?.creationAbsent();
      expect((await targetRow(targetId)).creationStartedAt).toBeNull();
      await options?.beforeCreate();
      return { externalId: "MLB-recreated", externalUrl: null };
    });
    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    expect(await processPublish(job)).toBe("published");
    expect((await targetRow(targetId)).externalId).toBe("MLB-recreated");
  });

  it("clears the durable guard when creation was definitively refused", async () => {
    const { tenantId, targetId } = await createTarget("Criação recusada pelo marketplace");
    publishProduct.mockImplementationOnce(async (_credentials, _input, options) => {
      await options?.beforeCreate();
      await options?.creationRejected();
      throw marketplaceError("creation refused", { retryable: false });
    });
    await expect(
      processPublish({
        data: { tenantId, listingTargetId: targetId },
        attemptsMade: 0,
        maxAttempts: 5,
      }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await targetRow(targetId)).creationStartedAt).toBeNull();
  });

  it("refuses a product taken out of the catalog after it was queued", async () => {
    const { tenantId, targetId } = await createTarget("Produto desativado na fila");
    await database
      .update(schema.supplierProducts)
      .set({ active: false })
      .where(eq(schema.supplierProducts.id, await productOfTarget(targetId)));
    publishProduct.mockClear();

    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    await expect(processPublish(job)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(publishProduct).not.toHaveBeenCalled();
    expect(await targetRow(targetId)).toMatchObject({
      status: "error",
      errorReason: unavailableMessage("product_inactive"),
    });
  });

  it("refuses every product of a supplier deactivated after it was queued", async () => {
    const own = await createTestProduct(database, {
      sku: "W-INATIVO",
      title: "Produto de fornecedor inativo",
      stock: 3,
    });
    extraCatalogs.push(own);
    const tenantId = tenants.first;
    const targetId = await createTestTarget(database, {
      tenantId,
      productId: own.productId,
      storeId: connectedStoreId,
      title: "Produto de fornecedor desativado",
    });
    await database
      .update(schema.suppliers)
      .set({ active: false })
      .where(eq(schema.suppliers.id, own.supplierId));
    publishProduct.mockClear();

    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    await expect(processPublish(job)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(publishProduct).not.toHaveBeenCalled();
    expect((await targetRow(targetId)).errorReason).toBe(unavailableMessage("supplier_inactive"));
  });

  it("refuses a publication whose shop moved to another supplier after it was queued", async () => {
    const other = await createTestProduct(database, {
      sku: "W-OUTRO",
      title: "Produto de outro fornecedor",
      stock: 3,
    });
    extraCatalogs.push(other);
    const tenantId = tenants.first;
    const store = await createTestStore(environment, tenantId, "connected");
    await database
      .insert(schema.storeSuppliers)
      .values({ storeConnectionId: store.id, supplierId: other.supplierId });
    const targetId = await createTestTarget(database, {
      tenantId,
      productId: catalog.productId,
      storeId: store.id,
      title: "Produto de fornecedor que a loja deixou de vender",
    });
    publishProduct.mockClear();

    const job = { data: { tenantId, listingTargetId: targetId }, attemptsMade: 0, maxAttempts: 5 };
    await expect(processPublish(job)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(publishProduct).not.toHaveBeenCalled();
    expect((await targetRow(targetId)).errorReason).toBe(STORE_SUPPLIER_CHANGED_MESSAGE);
  });

  it("rejects malformed payloads", async () => {
    await expect(
      processPublish({ data: { listingTargetId: "x" }, attemptsMade: 0, maxAttempts: 1 }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
