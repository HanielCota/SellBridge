import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  billingUsage,
  createListingFamilyWithListings,
  createProductModel,
  markTargetListingEnded,
  resetListingErrorsForRetry,
  saveShopeeProductCategory,
  upsertMarketplaceOrder,
} from "@sellbridge/database/repositories";
import { marketplaceError, type MarketplaceConnector } from "@sellbridge/marketplaces";
import { eq, inArray } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import {
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import {
  getShopeeGroupTargets,
  recordPreparationFailure,
} from "@sellbridge/database/repositories/listings";
import { createPublishListingProcessor } from "./publish-listing.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;
afterAll(async () => database.$client.end());

it("publishes one item for all variants, retries the group, and maps a sale to the chosen SKU", async () => {
  const tenants = await createTestTenants(database, 1);
  const supplier = await createTestProduct(database, {
    sku: randomUUID(),
    title: "Tênis",
    stock: 4,
  });
  const tenantId = tenants.first;

  try {
    const store = await createTestStore(environment, tenantId);
    await database
      .update(schema.storeConnections)
      .set({ marketplace: "shopee" })
      .where(eq(schema.storeConnections.id, store.id));
    await database
      .insert(schema.storeSuppliers)
      .values({ storeConnectionId: store.id, supplierId: supplier.supplierId });
    const sizes = ["38", "39"];
    const { modelId, combinationIds } = await createProductModel(database, {
      supplierId: supplier.supplierId,
      reviewStatus: "approved",
      values: {
        title: "Tênis Casual",
        description: "Tênis casual para usar no dia a dia.",
        categoryId: null,
        imageUrls: [],
        mercadoLivreAttributes: {},
        mercadoLivreCategoryId: null,
        mercadoLivreCategoryName: null,
        warrantyType: null,
        warrantyDays: null,
        videoUrl: null,
        madeToOrderDays: null,
        carrierOnly: false,
        fiscal: { ncm: "64039990", origin: 0, unit: "PAR", netWeightGrams: 400 },
      },
      grid: {
        colors: [{ name: "Preto", imageUrls: [] }],
        sizes,
        combinations: sizes.map((size) => ({
          color: "Preto",
          size,
          sku: randomUUID(),
          gtin: null,
          costCents: 2000,
          suggestedPriceCents: 5000,
          stock: size === "38" ? 0 : 4,
          netWeightGrams: null,
        })),
      },
    });
    const create = () =>
      createListingFamilyWithListings(
        database,
        tenantId,
        {
          modelId,
          familyName: "Tênis Casual",
          billing: null,
          listings: combinationIds.map((supplierProductId) => ({
            supplierProductId,
            title: "Tênis Casual",
            description: "Tênis para o dia a dia.",
            priceCents: 5000,
          })),
        },
        [store.id],
      );
    const created = await create();
    await expect(create()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await billingUsage(database, tenantId)).toMatchObject({ listings: 1 });
    const readTargets = () =>
      database
        .select()
        .from(schema.listingTargets)
        .where(inArray(schema.listingTargets.id, created.targetIds));
    const [firstTargetId] = created.targetIds;
    const [firstListing] = created.listed;

    if (!firstTargetId || !firstListing) {
      throw new Error("Publication group was not created");
    }
    expect(new Set((await readTargets()).map(({ shopeeGroupId }) => shopeeGroupId)).size).toBe(1);
    const groupId = (await readTargets())[0]?.shopeeGroupId;
    if (!groupId) throw new Error("Missing publication group");
    const snapshot = await getShopeeGroupTargets(database, tenantId, groupId);
    expect(await recordPreparationFailure(database, snapshot, "Aguardando capa", false)).toBe(true);
    expect(
      (await readTargets()).every(
        (row) => row.status === "pending" && row.errorReason === "Aguardando capa",
      ),
    ).toBe(true);
    expect(await recordPreparationFailure(database, snapshot, "Falha de capa", true)).toBe(true);
    expect((await readTargets()).map((row) => row.status)).toEqual(["error", "error"]);
    await resetListingErrorsForRetry(database, tenantId, [firstListing.listingId], {
      billing: null,
    });
    expect((await readTargets()).map((row) => row.status)).toEqual(["pending", "pending"]);
    // A previous version could leave one variant in error while its siblings kept retrying.
    const remainingId = created.targetIds[1];
    if (!remainingId) throw new Error("Missing sibling");
    await database
      .update(schema.listingTargets)
      .set({ status: "error", errorReason: "Falha de capa" })
      .where(eq(schema.listingTargets.id, firstTargetId));
    const recover = createPublishListingProcessor({
      ...environment,
      safetyUnits: 0,
      showcaseUnits: 0,
      acquireRateLimit: async () => {},
    });
    expect(
      await recover({
        data: { tenantId, listingTargetId: remainingId },
        attemptsMade: 0,
        maxAttempts: 3,
      }),
    ).toBe("not_pending");
    expect((await readTargets()).map(({ status }) => status)).toEqual(["error", "error"]);
    await resetListingErrorsForRetry(database, tenantId, [firstListing.listingId], {
      billing: null,
    });
    // The reseller picked the Shopee category on the second size only: the one item still uses it.
    const [, secondSizeId] = combinationIds;
    if (secondSizeId === undefined) {
      throw new Error("Second size was not created");
    }
    await saveShopeeProductCategory(database, tenantId, {
      supplierProductId: secondSizeId,
      categoryId: 100_021,
    });

    const publishShopeeModels = vi
      .fn<NonNullable<MarketplaceConnector["publishShopeeModels"]>>()
      .mockImplementationOnce(async (_store, _input, _models, options) => {
        expect(await recordPreparationFailure(database, snapshot, "Resultado atrasado", true)).toBe(
          false,
        );
        await options.beforeCreate();
        await options.beforeInitVariations();
        throw marketplaceError("Resposta temporariamente indisponível", { retryable: true });
      })
      .mockImplementationOnce(async (_store, input, models, options) => {
        expect(options.creationStartedAt).toBeInstanceOf(Date);
        expect(options.variationsStarted).toBe(true);
        expect(input.title).toBe("Tênis Casual");
        expect(input.shopeeCategoryId).toBe(100_021);
        const stockBySize = new Map(models.map(({ size, stock }) => [size, stock]));
        expect(stockBySize.get("38")).toBe(0);
        expect(stockBySize.get("39")).toBe(4);
        const mapped = models.map(({ targetId, size }) => ({
          targetId,
          externalId: `123:${size}`,
          externalUrl: "https://shopee.com.br/product/42/123",
        }));
        await options.recordModels(mapped);
        expect((await readTargets()).map(({ status }) => status)).toEqual([
          "publishing",
          "publishing",
        ]);
        return mapped;
      });
    const plainPublication = vi.fn<MarketplaceConnector["publishProduct"]>();
    const sync = vi.fn<MarketplaceConnector["updateStockPrice"]>(async () => {});
    const publish = createPublishListingProcessor({
      ...environment,
      safetyUnits: 0,
      showcaseUnits: 0,
      acquireRateLimit: async () => {},
      connectors: {
        ...environment.connectors,
        shopee: {
          ...environment.connectors.shopee,
          publishShopeeModels,
          publishProduct: plainPublication,
          updateStockPrice: sync,
        },
      },
    });
    const job = (listingTargetId: string, attemptsMade: number) => ({
      data: { tenantId, listingTargetId },
      attemptsMade,
      maxAttempts: 3,
    });

    await expect(publish(job(firstTargetId, 0))).rejects.toThrow(/temporariamente/);
    expect((await readTargets()).every(({ status }) => status === "pending")).toBe(true);
    const outcomes = await Promise.all(created.targetIds.map((id) => publish(job(id, 1))));
    expect(outcomes.filter((outcome) => outcome === "published")).toHaveLength(1);
    expect(publishShopeeModels).toHaveBeenCalledTimes(2);
    expect(plainPublication).not.toHaveBeenCalled();
    expect(sync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ externalId: "123:39", stock: 4 }),
    );

    const target = (await readTargets()).find(({ externalId }) => externalId === "123:39");
    const [listing] = await database
      .select()
      .from(schema.listings)
      .where(eq(schema.listings.id, target?.listingId ?? ""));
    const order = await upsertMarketplaceOrder(database, tenantId, store.id, {
      externalOrderId: randomUUID(),
      status: "paid",
      totalCents: 5000,
      buyerName: "Compradora de teste",
      orderedAt: new Date(),
      items: [
        { externalListingId: "123:39", title: "Tênis preto 39", quantity: 1, unitPriceCents: 5000 },
      ],
    });
    const [item] = await database
      .select()
      .from(schema.orderItems)
      .where(eq(schema.orderItems.orderId, order.orderId));
    expect(item?.supplierProductId).toBe(listing?.supplierProductId);
    expect(item?.listingTargetId).toBe(target?.id);

    await markTargetListingEnded(database, firstTargetId, "Anúncio removido");
    expect((await readTargets()).every(({ status }) => status === "error")).toBe(true);
    expect(
      await resetListingErrorsForRetry(database, tenantId, [firstListing.listingId], {
        billing: null,
      }),
    ).toHaveLength(2);
    expect(await billingUsage(database, tenantId)).toMatchObject({ listings: 1 });
  } finally {
    await tenants.cleanup();
    await supplier.cleanup();
  }
});

it("publishes separate products the reseller grouped as one item with the options she confirmed", async () => {
  const tenants = await createTestTenants(database, 1);
  const supplier = await createTestProduct(database, {
    sku: randomUUID(),
    title: "BOTINHA INFANTIL - ROSA BEBÊ 30/31",
    stock: 3,
  });
  const tenantId = tenants.first;

  try {
    const [second] = await database
      .insert(schema.supplierProducts)
      .values({
        supplierId: supplier.supplierId,
        sku: randomUUID(),
        title: "BOTINHA INFANTIL - ROSA BEBÊ 32/33",
        costCents: 2000,
        suggestedPriceCents: 4990,
        stock: 2,
        imageUrls: ["https://example.com/rosa-bebe.png"],
      })
      .returning({ id: schema.supplierProducts.id });
    if (second === undefined) {
      throw new Error("second product not created");
    }
    await database
      .update(schema.supplierProducts)
      .set({ imageUrls: ["https://example.com/rosa-bebe.png"] })
      .where(eq(schema.supplierProducts.id, supplier.productId));
    const store = await createTestStore(environment, tenantId);
    await database
      .update(schema.storeConnections)
      .set({ marketplace: "shopee" })
      .where(eq(schema.storeConnections.id, store.id));
    await database
      .insert(schema.storeSuppliers)
      .values({ storeConnectionId: store.id, supplierId: supplier.supplierId });
    const options = [
      { supplierProductId: supplier.productId, size: "30/31" },
      { supplierProductId: second.id, size: "32/33" },
    ];
    const created = await createListingFamilyWithListings(
      database,
      tenantId,
      {
        modelId: null,
        familyName: "Botinha Infantil Feminina",
        billing: null,
        listings: options.map(({ supplierProductId, size }) => ({
          supplierProductId,
          title: "Botinha Infantil Feminina",
          description: "Botinha infantil com forro de veludo.",
          priceCents: 7990,
          color: "Rosa Bebê",
          size,
        })),
      },
      [store.id],
    );
    expect(await billingUsage(database, tenantId)).toMatchObject({ listings: 1 });
    const publishShopeeModels = vi
      .fn<NonNullable<MarketplaceConnector["publishShopeeModels"]>>()
      .mockImplementation(async (_store, input, models, hooks) => {
        await hooks.beforeCreate();
        await hooks.beforeInitVariations();
        const mapped = models.map(({ targetId }, index) => ({
          targetId,
          externalId: `456:${index + 1}`,
          externalUrl: "https://shopee.com.br/product/42/456",
        }));
        await hooks.recordModels(mapped);
        return mapped;
      });
    const publish = createPublishListingProcessor({
      ...environment,
      safetyUnits: 0,
      showcaseUnits: 0,
      acquireRateLimit: async () => {},
      connectors: {
        ...environment.connectors,
        shopee: { ...environment.connectors.shopee, publishShopeeModels },
      },
    });
    const [firstTargetId = ""] = created.targetIds;

    const outcome = await publish({
      data: { tenantId, listingTargetId: firstTargetId },
      attemptsMade: 0,
      maxAttempts: 3,
    });

    expect(outcome).toBe("published");
    const [, input, models] = publishShopeeModels.mock.calls[0] ?? [];
    expect(input?.title).toBe("Botinha Infantil Feminina");
    expect(
      models?.map(({ color, size, colorImageUrl }) => ({ color, size, colorImageUrl })),
    ).toEqual(
      expect.arrayContaining([
        { color: "Rosa Bebê", size: "30/31", colorImageUrl: "https://example.com/rosa-bebe.png" },
        { color: "Rosa Bebê", size: "32/33", colorImageUrl: "https://example.com/rosa-bebe.png" },
      ]),
    );
  } finally {
    await tenants.cleanup();
    await supplier.cleanup();
  }
});

it("publishes one grouped listing of a shop at a time when several arrive together", async () => {
  const tenants = await createTestTenants(database, 1);
  const supplier = await createTestProduct(database, {
    sku: randomUUID(),
    title: "Camiseta básica P",
    stock: 3,
  });
  const tenantId = tenants.first;

  try {
    const products = await database
      .insert(schema.supplierProducts)
      .values(
        ["Camiseta básica M", "Regata básica P", "Regata básica M"].map((title) => ({
          supplierId: supplier.supplierId,
          sku: randomUUID(),
          title,
          costCents: 2000,
          suggestedPriceCents: 4990,
          stock: 2,
        })),
      )
      .returning({ id: schema.supplierProducts.id });
    const [secondShirt, firstTankTop, secondTankTop] = products;
    if (!secondShirt || !firstTankTop || !secondTankTop) {
      throw new Error("products not created");
    }
    const store = await createTestStore(environment, tenantId);
    await database
      .update(schema.storeConnections)
      .set({ marketplace: "shopee" })
      .where(eq(schema.storeConnections.id, store.id));
    await database
      .insert(schema.storeSuppliers)
      .values({ storeConnectionId: store.id, supplierId: supplier.supplierId });
    const createFamily = (familyName: string, productIds: readonly string[]) =>
      createListingFamilyWithListings(
        database,
        tenantId,
        {
          modelId: null,
          familyName,
          billing: null,
          listings: productIds.map((supplierProductId, index) => ({
            supplierProductId,
            title: familyName,
            description: `${familyName} de algodão.`,
            priceCents: 7990,
            color: "Branco",
            size: index === 0 ? "P" : "M",
          })),
        },
        [store.id],
      );
    const shirts = await createFamily("Camiseta Básica", [supplier.productId, secondShirt.id]);
    const tankTops = await createFamily("Regata Básica", [firstTankTop.id, secondTankTop.id]);
    let publishing = 0;
    let mostAtOnce = 0;
    let groupsPublished = 0;
    const publishShopeeModels = vi
      .fn<NonNullable<MarketplaceConnector["publishShopeeModels"]>>()
      .mockImplementation(async (_store, input, models, hooks) => {
        publishing += 1;
        mostAtOnce = Math.max(mostAtOnce, publishing);
        await hooks.beforeCreate();
        await new Promise((resolve) => setTimeout(resolve, 200));
        const itemId = input.title === "Camiseta Básica" ? 701 : 702;
        const mapped = models.map(({ targetId }, index) => ({
          targetId,
          externalId: `${itemId}:${index + 1}`,
          externalUrl: `https://shopee.com.br/product/42/${itemId}`,
        }));
        await hooks.recordModels(mapped);
        publishing -= 1;
        groupsPublished += 1;
        return mapped;
      });
    const publish = createPublishListingProcessor({
      ...environment,
      safetyUnits: 0,
      showcaseUnits: 0,
      acquireRateLimit: async () => {},
      connectors: {
        ...environment.connectors,
        shopee: { ...environment.connectors.shopee, publishShopeeModels },
      },
    });
    const job = (listingTargetId: string) => ({
      data: { tenantId, listingTargetId },
      attemptsMade: 0,
      maxAttempts: 3,
    });

    const groupsPublishedWhenLeft: number[] = [];
    const outcomes = await Promise.all(
      [...shirts.targetIds, ...tankTops.targetIds].map(async (id) => {
        const outcome = await publish(job(id));
        if (outcome === "not_pending") {
          groupsPublishedWhenLeft.push(groupsPublished);
        }
        return outcome;
      }),
    );

    expect(outcomes.filter((outcome) => outcome === "published")).toHaveLength(2);
    expect(publishShopeeModels).toHaveBeenCalledTimes(2);
    expect(mostAtOnce).toBe(1);
    // The jobs of the other colours and sizes leave at once instead of holding a worker slot.
    expect(groupsPublishedWhenLeft).toEqual([0, 0]);
  } finally {
    await tenants.cleanup();
    await supplier.cleanup();
  }
});

it("creates the grouped item again when Shopee never shows the one an earlier attempt started", async () => {
  const tenants = await createTestTenants(database, 1);
  const supplier = await createTestProduct(database, {
    sku: randomUUID(),
    title: "Camiseta básica P",
    stock: 3,
  });
  const tenantId = tenants.first;

  try {
    const [secondShirt] = await database
      .insert(schema.supplierProducts)
      .values({
        supplierId: supplier.supplierId,
        sku: randomUUID(),
        title: "Camiseta básica M",
        costCents: 2000,
        suggestedPriceCents: 4990,
        stock: 2,
      })
      .returning({ id: schema.supplierProducts.id });
    if (!secondShirt) {
      throw new Error("product not created");
    }
    const store = await createTestStore(environment, tenantId);
    await database
      .update(schema.storeConnections)
      .set({ marketplace: "shopee" })
      .where(eq(schema.storeConnections.id, store.id));
    await database
      .insert(schema.storeSuppliers)
      .values({ storeConnectionId: store.id, supplierId: supplier.supplierId });
    const family = await createListingFamilyWithListings(
      database,
      tenantId,
      {
        modelId: null,
        familyName: "Camiseta Básica",
        billing: null,
        listings: [supplier.productId, secondShirt.id].map((supplierProductId, index) => ({
          supplierProductId,
          title: "Camiseta Básica",
          description: "Camiseta Básica de algodão.",
          priceCents: 7990,
          color: "Branco",
          size: index === 0 ? "P" : "M",
        })),
      },
      [store.id],
    );
    const readTargets = () =>
      database
        .select()
        .from(schema.listingTargets)
        .where(inArray(schema.listingTargets.id, family.targetIds));
    const publishShopeeModels = vi
      .fn<NonNullable<MarketplaceConnector["publishShopeeModels"]>>()
      .mockImplementationOnce(async (_store, _input, _models, options) => {
        await options.beforeCreate();
        throw marketplaceError("Resposta temporariamente indisponível", { retryable: true });
      })
      .mockImplementationOnce(async (_store, _input, models, options) => {
        expect(options.creationStartedAt).toBeInstanceOf(Date);
        await options.creationAbsent();
        expect((await readTargets()).map(({ creationStartedAt }) => creationStartedAt)).toEqual([
          null,
          null,
        ]);
        await options.beforeCreate();
        const mapped = models.map(({ targetId }, index) => ({
          targetId,
          externalId: `801:${index + 1}`,
          externalUrl: "https://shopee.com.br/product/42/801",
        }));
        await options.recordModels(mapped);
        return mapped;
      });
    const publish = createPublishListingProcessor({
      ...environment,
      safetyUnits: 0,
      showcaseUnits: 0,
      acquireRateLimit: async () => {},
      connectors: {
        ...environment.connectors,
        shopee: { ...environment.connectors.shopee, publishShopeeModels },
      },
    });
    const [firstTargetId] = family.targetIds;
    if (!firstTargetId) {
      throw new Error("Publication group was not created");
    }
    const job = (attemptsMade: number) => ({
      data: { tenantId, listingTargetId: firstTargetId },
      attemptsMade,
      maxAttempts: 3,
    });

    await expect(publish(job(0))).rejects.toThrow(/temporariamente/);
    const outcome = await publish(job(1));

    expect(outcome).toBe("published");
    expect(publishShopeeModels).toHaveBeenCalledTimes(2);
  } finally {
    await tenants.cleanup();
    await supplier.cleanup();
  }
});

it("stores a final reason without promising a retry once the group's retries run out", async () => {
  const tenants = await createTestTenants(database, 1);
  const supplier = await createTestProduct(database, {
    sku: randomUUID(),
    title: "Tênis esportivo 38",
    stock: 3,
  });
  const tenantId = tenants.first;

  try {
    const [secondSize] = await database
      .insert(schema.supplierProducts)
      .values({
        supplierId: supplier.supplierId,
        sku: randomUUID(),
        title: "Tênis esportivo 39",
        costCents: 6000,
        suggestedPriceCents: 15990,
        stock: 2,
      })
      .returning({ id: schema.supplierProducts.id });
    if (!secondSize) {
      throw new Error("product not created");
    }
    const store = await createTestStore(environment, tenantId);
    await database
      .update(schema.storeConnections)
      .set({ marketplace: "shopee" })
      .where(eq(schema.storeConnections.id, store.id));
    await database
      .insert(schema.storeSuppliers)
      .values({ storeConnectionId: store.id, supplierId: supplier.supplierId });
    const family = await createListingFamilyWithListings(
      database,
      tenantId,
      {
        modelId: null,
        familyName: "Tênis Esportivo",
        billing: null,
        listings: [supplier.productId, secondSize.id].map((supplierProductId, index) => ({
          supplierProductId,
          title: "Tênis Esportivo",
          description: "Tênis esportivo leve para o dia a dia.",
          priceCents: 15990,
          color: "Preto",
          size: index === 0 ? "38" : "39",
        })),
      },
      [store.id],
    );
    const pendingMessage = "A Shopee ainda não ativou. O SellBridge tenta de novo sozinho.";
    const finalMessage = "A Shopee não deixou ativar este anúncio. Clique em Tentar de novo.";
    const publishShopeeModels = vi
      .fn<NonNullable<MarketplaceConnector["publishShopeeModels"]>>()
      .mockRejectedValue(
        marketplaceError(pendingMessage, { retryable: true, exhaustedMessage: finalMessage }),
      );
    const publish = createPublishListingProcessor({
      ...environment,
      safetyUnits: 0,
      showcaseUnits: 0,
      acquireRateLimit: async () => {},
      connectors: {
        ...environment.connectors,
        shopee: { ...environment.connectors.shopee, publishShopeeModels },
      },
    });
    const [targetId] = family.targetIds;
    if (!targetId) {
      throw new Error("Publication group was not created");
    }

    await expect(
      publish({ data: { tenantId, listingTargetId: targetId }, attemptsMade: 2, maxAttempts: 3 }),
    ).rejects.toThrow(finalMessage);

    const targets = await database
      .select({ status: schema.listingTargets.status, reason: schema.listingTargets.errorReason })
      .from(schema.listingTargets)
      .where(inArray(schema.listingTargets.id, family.targetIds));
    expect(targets).toEqual([
      { status: "error", reason: finalMessage },
      { status: "error", reason: finalMessage },
    ]);
  } finally {
    await tenants.cleanup();
    await supplier.cleanup();
  }
});
