import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import { recordWebhookEvent } from "@sellbridge/database/repositories";
import {
  marketplaceError,
  openShippingAddress,
  ORDER_UNDER_REVIEW_CAUSE,
  RETURN_UNDER_REVIEW_CAUSE,
} from "@sellbridge/marketplaces";
import { encodeMockOrderResource } from "@sellbridge/marketplaces/testing";
import { logger } from "@sellbridge/shared/logger";
import { UnrecoverableError } from "bullmq";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublishedTestTarget,
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { ORDER_UNDER_REVIEW_NOTE } from "./store-order-catch-up.ts";
import { createWebhookEventProcessor } from "./webhook-event.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;
const requestStockSync = vi.fn<() => Promise<void>>();
const requestAutoForward = vi.fn<(orderId: string) => Promise<void>>();
const acquireRateLimit = vi.fn<(key: string) => Promise<void>>();
const processWebhook = createWebhookEventProcessor({
  ...environment,
  acquireRateLimit,
  requestStockSync,
  requestAutoForward,
  requestCatchUp: async () => {},
});

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
let tenantId = "";
let shopId = "";
let targetId = "";

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  tenantId = tenants.first;
  catalog = await createTestProduct(database, { sku: "WH-1", title: "Produto webhook", stock: 5 });
  const store = await createTestStore(environment, tenantId);
  shopId = store.externalShopId;
  targetId = await createPublishedTestTarget(database, {
    tenantId,
    productId: catalog.productId,
    storeId: store.id,
    title: "Anúncio webhook",
    externalId: "MOCK-ITEM-WH",
  });
});

afterAll(async () => {
  await database.delete(schema.webhookEvents).where(inArray(schema.webhookEvents.id, eventIds));
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});
const eventIds: string[] = [];

async function recordEvent(payload: Record<string, unknown>, topic = "orders"): Promise<string> {
  const result = await recordWebhookEvent(database, {
    marketplace: "mock",
    externalEventId: randomUUID(),
    topic,
    rawPayload: payload,
    signatureValid: true,
  });
  if (result.status !== "created") {
    throw new Error("evento não criado");
  }
  eventIds.push(result.id);
  return result.id;
}

function job(webhookEventId: string) {
  return { data: { webhookEventId }, attemptsMade: 0, maxAttempts: 5 };
}

beforeEach(() => {
  requestStockSync.mockReset();
  requestStockSync.mockResolvedValue(undefined);
  requestAutoForward.mockReset();
  requestAutoForward.mockResolvedValue(undefined);
  acquireRateLimit.mockReset();
  acquireRateLimit.mockResolvedValue(undefined);
});

const orderResource = (
  externalListingId = "MOCK-ITEM-WH",
  status: "paid" | "pending" = "paid",
  externalOrderId = `SIM-${randomUUID()}`,
) =>
  encodeMockOrderResource({
    externalOrderId,
    status,
    totalCents: 4990,
    marketplaceFeeCents: 700,
    buyerName: "Comprador",
    orderedAt: new Date().toISOString(),
    items: [
      {
        externalListingId,
        title: "Anúncio webhook",
        quantity: 1,
        unitPriceCents: 4990,
      },
    ],
  });

async function setStoreStatus(status: "connected" | "expired") {
  await database
    .update(schema.storeConnections)
    .set({ status })
    .where(eq(schema.storeConnections.externalShopId, shopId));
}

describe("webhook-event processor", () => {
  it("fetches the order, stores it with our cost and is idempotent", async () => {
    const eventId = await recordEvent({ shopId, resource: orderResource() });
    expect(await processWebhook(job(eventId))).toBe("order_created");
    expect(await processWebhook(job(eventId))).toBe("already_processed");

    const rows = await database
      .select({ cost: schema.orderItems.unitCostCents, target: schema.orderItems.listingTargetId })
      .from(schema.orderItems)
      .where(eq(schema.orderItems.tenantId, tenantId));
    expect(rows).toEqual([{ cost: 2000, target: targetId }]);
  });

  // Regression (security audit, 31/10/2026): each unsigned notification for a connected store made
  // a marketplace call with no per-store limit, unlike publishing and stock sync.
  it("spends the store's rate limit before asking the marketplace for the order", async () => {
    const eventId = await recordEvent({ shopId, resource: orderResource() });

    await processWebhook(job(eventId));

    const [store] = await database
      .select({ id: schema.storeConnections.id })
      .from(schema.storeConnections)
      .where(eq(schema.storeConnections.externalShopId, shopId));
    expect(acquireRateLimit).toHaveBeenCalledWith(`mock:${store?.id}`);
  });

  it("stores the address sent with the order encrypted, and keeps it on a later update", async () => {
    const externalOrderId = `SIM-${randomUUID()}`;
    const address = {
      recipient: "Ana Souza",
      street: "Rua das Palmeiras",
      number: "120",
      complement: "",
      neighborhood: "Centro",
      city: "Campinas",
      state: "SP",
      postalCode: "13010-000",
    };
    const withAddress = encodeMockOrderResource({
      externalOrderId,
      status: "paid",
      totalCents: 4990,
      marketplaceFeeCents: 700,
      buyerName: "Comprador",
      shippingAddress: address,
      orderedAt: new Date().toISOString(),
      items: [
        { externalListingId: "MOCK-ITEM-WH", title: "Anúncio", quantity: 1, unitPriceCents: 4990 },
      ],
    });
    await processWebhook(job(await recordEvent({ shopId, resource: withAddress })));
    const withoutAddress = orderResource("MOCK-ITEM-WH", "paid", externalOrderId);
    expect(await processWebhook(job(await recordEvent({ shopId, resource: withoutAddress })))).toBe(
      "order_updated",
    );
    const [row] = await database
      .select({ sealed: schema.orders.shippingAddressEnc })
      .from(schema.orders)
      .where(eq(schema.orders.externalOrderId, externalOrderId));
    expect(row?.sealed).not.toContain("Palmeiras");
    expect(openShippingAddress(environment.cipher, row?.sealed ?? null)).toEqual(address);
  });
});

async function storeStamp(eventId: string) {
  const [row] = await database
    .select({
      lastWebhookAt: schema.storeConnections.lastWebhookAt,
      receivedAt: schema.webhookEvents.receivedAt,
    })
    .from(schema.storeConnections)
    .innerJoin(schema.webhookEvents, eq(schema.webhookEvents.id, eventId))
    .where(eq(schema.storeConnections.externalShopId, shopId));
  return row;
}

/** The store as if no event had come yet, so the next one stamps it (stamps step a minute). */
async function clearStoreStamp() {
  await database
    .update(schema.storeConnections)
    .set({ lastWebhookAt: null })
    .where(eq(schema.storeConnections.externalShopId, shopId));
}

describe("store health stamp", () => {
  it("stamps the store with the time of the marketplace's event", async () => {
    await clearStoreStamp();
    const eventId = await recordEvent({ shopId, resource: orderResource() });
    await processWebhook(job(eventId));
    const row = await storeStamp(eventId);
    expect(row?.lastWebhookAt).toEqual(row?.receivedAt);
  });

  it("stamps a store waiting on a reconnection too: the marketplace still talks about it", async () => {
    await clearStoreStamp();
    await setStoreStatus("expired");
    try {
      const eventId = await recordEvent({ shopId, resource: orderResource() });
      expect(await processWebhook(job(eventId))).toBe("awaiting_reconnection");
      const row = await storeStamp(eventId);
      expect(row?.lastWebhookAt).toEqual(row?.receivedAt);
    } finally {
      await setStoreStatus("connected");
    }
  });
});

describe("webhook-event processor: stock and held sales", () => {
  it("asks to forward a paid order on its own, not one still waiting for payment", async () => {
    const externalOrderId = `SIM-${randomUUID()}`;
    const paid = await recordEvent({
      shopId,
      resource: orderResource("MOCK-ITEM-WH", "paid", externalOrderId),
    });
    expect(await processWebhook(job(paid))).toBe("order_created");
    const [paidOrder] = await database
      .select({ id: schema.orders.id })
      .from(schema.orders)
      .where(eq(schema.orders.externalOrderId, externalOrderId));
    expect(requestAutoForward).toHaveBeenCalledWith(paidOrder?.id);

    requestAutoForward.mockClear();
    const pending = await recordEvent({
      shopId,
      resource: orderResource("MOCK-ITEM-WH", "pending"),
    });
    expect(await processWebhook(job(pending))).toBe("order_created");
    expect(requestAutoForward).not.toHaveBeenCalled();
  });

  it("keeps the order when asking to forward it fails", async () => {
    requestAutoForward.mockRejectedValue(new Error("Redis fora do ar"));
    const eventId = await recordEvent({ shopId, resource: orderResource() });
    expect(await processWebhook(job(eventId))).toBe("order_created");
  });

  it("asks for a stock sync right away when the order moved supplier stock", async () => {
    const eventId = await recordEvent({ shopId, resource: orderResource() });
    expect(await processWebhook(job(eventId))).toBe("order_created");
    expect(requestStockSync).toHaveBeenCalledTimes(1);
  });

  it("does not ask for a sync when the order touched no stock of ours", async () => {
    const eventId = await recordEvent({ shopId, resource: orderResource("NOT-OURS") });
    expect(await processWebhook(job(eventId))).toBe("order_created");
    expect(requestStockSync).not.toHaveBeenCalled();
  });

  it("keeps the order when the sync request fails: the scheduled sync catches up", async () => {
    requestStockSync.mockRejectedValue(new Error("Redis indisponível"));
    const eventId = await recordEvent({ shopId, resource: orderResource() });
    expect(await processWebhook(job(eventId))).toBe("order_created");
  });

  // Regression (security audit, 26/10/2026): the event waited unprocessed for the reconnection,
  // so anyone who knows the app's public id could pile up events retried every 5 minutes and
  // never deleted. It is closed now; the reconnection reads the sales from the marketplace
  // (store-order-catch-up.test.ts).
  it("closes a sale's event while the store has lost its access, with the reason", async () => {
    await setStoreStatus("expired");
    try {
      const eventId = await recordEvent({ shopId, resource: orderResource() });
      expect(await processWebhook(job(eventId))).toBe("awaiting_reconnection");
      const closed = await database.query.webhookEvents.findFirst({
        where: eq(schema.webhookEvents.id, eventId),
      });
      // Processed: the sweeper leaves it alone and the 30-day pruning removes it.
      expect(closed?.processedAt).not.toBeNull();
      // The note names the store, so its reconnection checks the event once more.
      expect(closed?.error).toMatch(
        /^Loja sem acesso: as vendas entram pela busca feita quando a loja for reconectada \(loja [0-9a-f-]{36}\)$/,
      );

      await setStoreStatus("connected");
      expect(await processWebhook(job(eventId))).toBe("already_processed");
    } finally {
      await setStoreStatus("connected");
    }
  });

  it("delivers a shop's sale to the organization connected to it now, never a former one", async () => {
    const owners = await createTestTenants(database, 2);
    const [formerOwner, currentOwner] = owners.ids;
    if (formerOwner === undefined || currentOwner === undefined) {
      throw new Error("tenants ausentes");
    }
    try {
      const current = await createTestStore(environment, currentOwner);
      await database.insert(schema.storeConnections).values({
        tenantId: formerOwner,
        marketplace: "mock",
        externalShopId: current.externalShopId,
        shopName: "Loja antiga",
        status: "disconnected",
      });
      const eventId = await recordEvent({
        shopId: current.externalShopId,
        resource: orderResource("NOT-OURS"),
      });
      expect(await processWebhook(job(eventId))).toBe("order_created");
      const owned = await database
        .select({ tenantId: schema.orders.tenantId })
        .from(schema.orders)
        .where(inArray(schema.orders.tenantId, owners.ids));
      expect(owned).toEqual([{ tenantId: currentOwner }]);
    } finally {
      await owners.cleanup();
    }
  });

  it("ignores other topics and events from unknown shops", async () => {
    expect(
      await processWebhook(job(await recordEvent({ shopId, resource: "x" }, "questions"))),
    ).toBe("ignored_topic");
    expect(
      await processWebhook(job(await recordEvent({ shopId: "loja-desconhecida", resource: "x" }))),
    ).toBe("unknown_store");
  });

  // Regression (03/12/2026): Shopee sales came in only through the periodic check, and a notice
  // the worker could not use was closed with a database note and no log line, so no one could
  // tell from the logs why it was dropped.
  it("logs why it closes a sale's event from a shop no store is connected to", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    try {
      const eventId = await recordEvent({ shopId: "loja-sem-conexao", resource: orderResource() });

      expect(await processWebhook(job(eventId))).toBe("unknown_store");

      expect(warn).toHaveBeenCalledWith("webhook.event_skipped", {
        webhookEventId: eventId,
        marketplace: "mock",
        topic: "orders",
        outcome: "unknown_store",
        externalShopId: "loja-sem-conexao",
        reason: "Nenhuma loja conectada corresponde ao evento",
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("closes the event with the reason when the marketplace's answer can never be stored", async () => {
    const eventId = await recordEvent({ shopId, resource: "mock-order.invalido" });
    // No retry and no sweep: the same answer would come back every time.
    await expect(processWebhook(job(eventId))).rejects.toBeInstanceOf(UnrecoverableError);
    const row = await database.query.webhookEvents.findFirst({
      where: eq(schema.webhookEvents.id, eventId),
    });
    expect(row?.processedAt).toBeInstanceOf(Date);
    expect(row?.error).toBe("Pedido simulado em formato inválido");
  });
});

// Regression (production audit, 01/12/2026): a Shopee order in IN_CANCEL or TO_RETURN failed as a
// temporary error, so its event was retried for 24 hours and then abandoned.
describe("webhook-event processor: order under a cancellation or return review", () => {
  const underReview = marketplaceError(
    "A Shopee ainda está analisando o cancelamento ou a devolução deste pedido.",
    { retryable: true, causes: [ORDER_UNDER_REVIEW_CAUSE] },
  );
  const fetchUnderReview = vi.fn<() => Promise<never>>().mockRejectedValue(underReview);
  const processUnderReview = createWebhookEventProcessor({
    ...environment,
    acquireRateLimit,
    requestStockSync,
    requestAutoForward,
    requestCatchUp: async () => {},
    connectors: {
      ...environment.connectors,
      mock: {
        ...environment.connectors.mock,
        fetchOrder: fetchUnderReview,
      },
    },
  });

  it.each([
    { reviewed: "return", causes: [ORDER_UNDER_REVIEW_CAUSE, RETURN_UNDER_REVIEW_CAUSE] },
    { reviewed: "cancellation", causes: [ORDER_UNDER_REVIEW_CAUSE] },
  ])("records on the sale what is under review: $reviewed", async ({ reviewed, causes }) => {
    const externalOrderId = `SIM-RETURN-${randomUUID()}`;
    const stored = await recordEvent({
      shopId,
      resource: orderResource("MOCK-ITEM-WH", "paid", externalOrderId),
    });
    await processWebhook(job(stored));
    const eventId = await recordEvent({ shopId, resource: externalOrderId });
    fetchUnderReview.mockRejectedValueOnce(
      marketplaceError("Em análise", { retryable: true, causes }),
    );

    await processUnderReview(job(eventId));

    const order = await database.query.orders.findFirst({
      where: eq(schema.orders.externalOrderId, externalOrderId),
      columns: { returnReviewStartedAt: true, returnReviewEndedAt: true, cancelRequestedAt: true },
    });
    expect(order?.returnReviewStartedAt !== null).toBe(reviewed === "return");
    expect(order?.cancelRequestedAt !== null).toBe(reviewed === "cancellation");
    expect(order?.returnReviewEndedAt).toBeNull();
  });

  it("closes the event with a note and keeps the stored sale as it was", async () => {
    const externalOrderId = `SIM-REVIEW-${randomUUID()}`;
    const stored = await recordEvent({
      shopId,
      resource: orderResource("MOCK-ITEM-WH", "paid", externalOrderId),
    });
    await processWebhook(job(stored));
    const reviewed = await recordEvent({ shopId, resource: `review-${externalOrderId}` });

    const outcome = await processUnderReview(job(reviewed));

    expect(outcome).toBe("order_under_review");
    const row = await database.query.webhookEvents.findFirst({
      where: eq(schema.webhookEvents.id, reviewed),
    });
    expect(row?.processedAt).toBeInstanceOf(Date);
    expect(row?.error).toBe(ORDER_UNDER_REVIEW_NOTE);
    const order = await database.query.orders.findFirst({
      where: eq(schema.orders.externalOrderId, externalOrderId),
      columns: { status: true },
    });
    expect(order?.status).toBe("paid");
  });
});
