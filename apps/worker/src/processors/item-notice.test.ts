import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import { recordWebhookEvent } from "@sellbridge/database/repositories";
import { marketplaceError, parseMercadoLivreNotice } from "@sellbridge/marketplaces";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublishedTestTarget,
  createTestProduct,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import type { NoticeReaders } from "./marketplace-notice.ts";
import { createWebhookEventProcessor } from "./webhook-event.ts";

const DELETED_REASON = "Este anúncio foi excluído no Mercado Livre e saiu do ar.";

const environment = createWorkerTestEnvironment();
const { database, cipher } = environment;
const acquireRateLimit = vi.fn<(key: string) => Promise<void>>();
const readItemState = vi.fn<NonNullable<NoticeReaders["readItemState"]>>();
const readers: NoticeReaders = {
  parseNotice: (_marketplace, topic, rawPayload) => parseMercadoLivreNotice(topic, rawPayload),
  readShipmentOrders: vi.fn<NoticeReaders["readShipmentOrders"]>(),
  readShipping: vi.fn<NoticeReaders["readShipping"]>(),
  readClaim: vi.fn<NoticeReaders["readClaim"]>(),
};

function webhookProcessor(noticeReaders: NoticeReaders) {
  return createWebhookEventProcessor({
    ...environment,
    acquireRateLimit,
    requestStockSync: async () => {},
    requestAutoForward: async () => {},
    requestCatchUp: async () => {},
    notices: noticeReaders,
  });
}

const processWebhook = webhookProcessor({ ...readers, readItemState });

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
/** A product its supplier stops offering, apart so the other tests keep selling `catalog`. */
let offCatalog: Awaited<ReturnType<typeof createTestProduct>>;
let storeId = "";
/** Numeric like a Mercado Livre seller id, unique per run. */
const shopId = String(Date.now() + 11);
let itemCounter = 0;
const eventIds: string[] = [];

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  catalog = await createTestProduct(database, { sku: "ITM-1", title: "Capa", stock: 9 });
  offCatalog = await createTestProduct(database, { sku: "ITM-OFF", title: "Capa", stock: 9 });
  const [store] = await database
    .insert(schema.storeConnections)
    .values({
      tenantId: tenants.first,
      marketplace: "mercado_livre",
      externalShopId: shopId,
      shopName: "Loja anúncios",
      accessTokenEnc: cipher.encrypt("ml-access-token"),
      refreshTokenEnc: cipher.encrypt("ml-refresh-token"),
      expiresAt: new Date(Date.now() + 3_600_000),
      status: "connected",
    })
    .returning();
  if (store === undefined) throw new Error("loja de teste");
  storeId = store.id;
});

afterAll(async () => {
  await database.delete(schema.webhookEvents).where(inArray(schema.webhookEvents.id, eventIds));
  await tenants.cleanup();
  await catalog.cleanup();
  await offCatalog.cleanup();
  await database.$client.end();
});

beforeEach(() => {
  acquireRateLimit.mockReset();
  readItemState.mockReset();
  acquireRateLimit.mockResolvedValue(undefined);
});

function newItemId(): string {
  itemCounter += 1;
  return `MLB${Date.now()}${itemCounter}`;
}

async function publishedItem(itemId: string): Promise<string> {
  return createPublishedTestTarget(database, {
    tenantId: tenants.first,
    productId: catalog.productId,
    storeId,
    title: "Capa de celular",
    externalId: itemId,
  });
}

/** An items notification as Mercado Livre stores it. */
async function itemNotice(itemId: string): Promise<string> {
  const result = await recordWebhookEvent(database, {
    marketplace: "mercado_livre",
    externalEventId: randomUUID(),
    topic: "items",
    rawPayload: {
      _id: randomUUID(),
      resource: `/items/${itemId}`,
      user_id: shopId,
      topic: "items",
      application_id: 1,
    },
    signatureValid: true,
  });
  if (result.status !== "created") throw new Error("evento não criado");
  eventIds.push(result.id);
  return result.id;
}

function job(webhookEventId: string) {
  return { data: { webhookEventId }, attemptsMade: 0, maxAttempts: 5 };
}

async function target(targetId: string) {
  const [row] = await database
    .select({
      status: schema.listingTargets.status,
      errorReason: schema.listingTargets.errorReason,
    })
    .from(schema.listingTargets)
    .where(eq(schema.listingTargets.id, targetId));
  return row;
}

async function pause(targetId: string) {
  const [row] = await database
    .select({
      status: schema.listingTargets.status,
      pauseReason: schema.listingTargets.pauseReason,
    })
    .from(schema.listingTargets)
    .where(eq(schema.listingTargets.id, targetId));
  return row;
}

describe("items notification", () => {
  it("takes an item deleted on Mercado Livre off the air", async () => {
    const itemId = newItemId();
    const targetId = await publishedItem(itemId);
    readItemState.mockResolvedValue({ kind: "ended", reason: DELETED_REASON });

    const outcome = await processWebhook(job(await itemNotice(itemId)));

    expect(outcome).toBe("item_ended");
    expect(readItemState).toHaveBeenCalledWith(
      { externalShopId: shopId, accessToken: "ml-access-token" },
      itemId,
    );
    expect(await target(targetId)).toEqual({ status: "error", errorReason: DELETED_REASON });
  });

  it("keeps an item that is still selling on the air", async () => {
    const itemId = newItemId();
    const targetId = await publishedItem(itemId);
    readItemState.mockResolvedValue({ kind: "live" });

    const outcome = await processWebhook(job(await itemNotice(itemId)));

    expect(outcome).toBe("item_live");
    expect((await target(targetId))?.status).toBe("published");
  });

  it("shows an item Mercado Livre put under review as paused with that reason", async () => {
    const itemId = newItemId();
    const targetId = await publishedItem(itemId);
    readItemState.mockResolvedValue({ kind: "held", reason: "marketplace_review" });

    const outcome = await processWebhook(job(await itemNotice(itemId)));

    expect(outcome).toBe("item_held");
    expect(await pause(targetId)).toEqual({ status: "paused", pauseReason: "marketplace_review" });
  });

  it("updates the hold reason and keeps it if the next state is unrecognized", async () => {
    const itemId = newItemId();
    const targetId = await publishedItem(itemId);
    readItemState.mockResolvedValue({ kind: "held", reason: "marketplace_paused" });
    await processWebhook(job(await itemNotice(itemId)));
    readItemState.mockResolvedValue({ kind: "held", reason: "marketplace_review" });
    await processWebhook(job(await itemNotice(itemId)));
    readItemState.mockResolvedValue({ kind: "unchanged" });
    expect(await processWebhook(job(await itemNotice(itemId)))).toBe("item_unchanged");
    expect(await pause(targetId)).toEqual({ status: "paused", pauseReason: "marketplace_review" });
  });

  it("puts the item back on the air once Mercado Livre sells it again", async () => {
    const itemId = newItemId();
    const targetId = await publishedItem(itemId);
    readItemState.mockResolvedValue({ kind: "held", reason: "marketplace_paused" });
    await processWebhook(job(await itemNotice(itemId)));
    readItemState.mockResolvedValue({ kind: "live" });

    const outcome = await processWebhook(job(await itemNotice(itemId)));

    expect(outcome).toBe("item_live");
    expect(await pause(targetId)).toEqual({ status: "published", pauseReason: null });
  });

  it("keeps the item paused with the SellBridge rule that blocks it when Mercado Livre releases it", async () => {
    const itemId = newItemId();
    const targetId = await createPublishedTestTarget(database, {
      tenantId: tenants.first,
      productId: offCatalog.productId,
      storeId,
      title: "Capa sem fornecedor",
      externalId: itemId,
    });
    readItemState.mockResolvedValue({ kind: "held", reason: "marketplace_review" });
    await processWebhook(job(await itemNotice(itemId)));
    const [listed] = await database
      .select({ productId: schema.listings.supplierProductId })
      .from(schema.listingTargets)
      .innerJoin(schema.listings, eq(schema.listings.id, schema.listingTargets.listingId))
      .where(eq(schema.listingTargets.id, targetId));
    if (listed === undefined) throw new Error("publicação de teste");
    await database
      .update(schema.supplierProducts)
      .set({ active: false })
      .where(eq(schema.supplierProducts.id, listed.productId));
    readItemState.mockResolvedValue({ kind: "live" });

    const outcome = await processWebhook(job(await itemNotice(itemId)));

    expect(outcome).toBe("item_live");
    expect(await pause(targetId)).toEqual({
      status: "paused",
      pauseReason: "supplier_unavailable",
    });
  });

  it("keeps the reseller's own pause when Mercado Livre pauses or releases the item", async () => {
    const itemId = newItemId();
    const targetId = await publishedItem(itemId);
    await database
      .update(schema.listingTargets)
      .set({ status: "paused", pauseRequested: true, pauseReason: "seller" })
      .where(eq(schema.listingTargets.id, targetId));
    readItemState.mockResolvedValue({ kind: "held", reason: "marketplace_paused" });
    await processWebhook(job(await itemNotice(itemId)));
    readItemState.mockResolvedValue({ kind: "live" });

    await processWebhook(job(await itemNotice(itemId)));

    expect(await pause(targetId)).toEqual({ status: "paused", pauseReason: "seller" });
  });

  it("keeps the item on the air when Mercado Livre cannot be read now", async () => {
    const itemId = newItemId();
    const targetId = await publishedItem(itemId);
    readItemState.mockRejectedValue(
      marketplaceError("Mercado Livre fora do ar", { retryable: true, status: 503 }),
    );

    await expect(processWebhook(job(await itemNotice(itemId)))).rejects.toThrow(
      "Mercado Livre fora do ar",
    );

    expect((await target(targetId))?.status).toBe("published");
  });

  it("never reads an item that is not a publication on the air", async () => {
    const outcome = await processWebhook(job(await itemNotice(newItemId())));

    expect(outcome).toBe("item_outside_sellbridge");
    expect(readItemState).not.toHaveBeenCalled();
  });

  it("only stores item notifications while items are not read", async () => {
    const itemId = newItemId();
    const targetId = await publishedItem(itemId);
    const storeOnly = webhookProcessor(readers);

    const outcome = await storeOnly(job(await itemNotice(itemId)));

    expect(outcome).toBe("ignored_topic");
    expect((await target(targetId))?.status).toBe("published");
  });
});
