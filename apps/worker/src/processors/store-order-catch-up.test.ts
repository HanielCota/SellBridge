import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import { markWebhookProcessed, recordWebhookEvent } from "@sellbridge/database/repositories";
import {
  type MarketplaceOrder,
  type MarketplaceOrderBatch,
  marketplaceAuthError,
  marketplaceError,
  ORDER_UNDER_REVIEW_CAUSE,
  RETURN_UNDER_REVIEW_CAUSE,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { encodeMockOrderResource } from "@sellbridge/marketplaces/testing";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublishedTestTarget,
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import type { StoreOrderCatchUpJob } from "@sellbridge/shared/queues";
import { heldEventNote, ORDER_UNDER_REVIEW_NOTE } from "./store-order-catch-up.ts";
import { createWebhookEventProcessor } from "./webhook-event.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;
const listOrders =
  vi.fn<(credentials: StoreCredentials, since: Date) => Promise<MarketplaceOrderBatch>>();
const mockConnector = environment.connectors.mock;
const fetchFromMockMarketplace = async (credentials: StoreCredentials, resource: string) =>
  mockConnector.fetchOrder(credentials, resource);
const fetchOrder =
  vi.fn<(credentials: StoreCredentials, resource: string) => Promise<MarketplaceOrder>>();
const requestStockSync = vi.fn<() => Promise<void>>();
const requestAutoForward = vi.fn<(orderId: string) => Promise<void>>();
const requestCatchUp = vi.fn<(job: StoreOrderCatchUpJob) => Promise<void>>();
const processWebhook = createWebhookEventProcessor({
  ...environment,
  acquireRateLimit: async () => {},
  connectors: {
    ...environment.connectors,
    mock: { ...environment.connectors.mock, listOrders, fetchOrder },
  },
  requestStockSync,
  requestAutoForward,
  requestCatchUp,
});

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
let storeId = "";
let shopId = "";
const eventIds: string[] = [];

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  catalog = await createTestProduct(database, {
    sku: "CU-1",
    title: "Produto reconexão",
    stock: 5,
  });
  const store = await createTestStore(environment, tenants.first);
  storeId = store.id;
  shopId = store.externalShopId;
  await createPublishedTestTarget(database, {
    tenantId: tenants.first,
    productId: catalog.productId,
    storeId,
    title: "Anúncio reconexão",
    externalId: "MOCK-ITEM-CU",
  });
});

afterAll(async () => {
  await database.delete(schema.webhookEvents).where(inArray(schema.webhookEvents.id, eventIds));
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

/** The test's clock; webhook events still get the database's own receive time. */
const NOW = new Date("2026-10-24T12:00:00.000Z");
const ONE_MINUTE_IN_MS = 60_000;

beforeEach(() => {
  // Only Date is faked, so the database and Redis clients keep their real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  listOrders.mockReset();
  fetchOrder.mockReset();
  fetchOrder.mockImplementation(fetchFromMockMarketplace);
  requestStockSync.mockReset();
  requestStockSync.mockResolvedValue(undefined);
  requestAutoForward.mockReset();
  requestAutoForward.mockResolvedValue(undefined);
  requestCatchUp.mockReset();
  requestCatchUp.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

function sale(externalOrderId: string): MarketplaceOrder {
  return {
    externalOrderId,
    status: "paid",
    totalCents: 4990,
    marketplaceFeeCents: 700,
    buyerName: "Comprador",
    orderedAt: NOW,
    items: [
      {
        externalListingId: "MOCK-ITEM-CU",
        title: "Anúncio reconexão",
        quantity: 1,
        unitPriceCents: 4990,
      },
    ],
  };
}

function catchUpJob(since: string, more: Partial<StoreOrderCatchUpJob> = {}) {
  return { data: { storeConnectionId: storeId, since, ...more }, attemptsMade: 0, maxAttempts: 5 };
}

async function ordersOf(externalOrderIds: string[]) {
  const rows = await database
    .select({ externalOrderId: schema.orders.externalOrderId, tenantId: schema.orders.tenantId })
    .from(schema.orders)
    .where(eq(schema.orders.storeConnectionId, storeId));
  return rows.filter((row) => externalOrderIds.includes(row.externalOrderId));
}

// Regression (security audit, 26/10/2026): notifications about a store without access are closed
// on arrival now, so the reconnection has to bring the sales in from the marketplace itself.
describe("store order catch-up after a reconnection", () => {
  it("reads the sales since the given time and stores them for the store's organization", async () => {
    const ids = [`CU-${randomUUID()}`, `CU-${randomUUID()}`];
    listOrders.mockResolvedValue({ orders: ids.map(sale), resumeFrom: null });
    const since = "2026-10-20T00:00:00.000Z";

    expect(await processWebhook(catchUpJob(since))).toBe("orders_caught_up");

    expect(listOrders).toHaveBeenCalledWith(expect.anything(), new Date(since));
    const stored = await ordersOf(ids);
    expect(stored).toHaveLength(2);
    expect(stored.every((row) => row.tenantId === tenants.first)).toBe(true);
    expect(requestAutoForward).toHaveBeenCalledTimes(2);
  });

  it("only updates sales already stored when the catch-up runs again", async () => {
    const ids = [`CU-${randomUUID()}`];
    listOrders.mockResolvedValue({ orders: ids.map(sale), resumeFrom: null });

    await processWebhook(catchUpJob("2026-10-21T00:00:00.000Z"));
    await processWebhook(catchUpJob("2026-10-21T00:00:00.000Z"));

    expect(await ordersOf(ids)).toHaveLength(1);
  });

  it("schedules another round from the last order read when the marketplace stopped at its limit", async () => {
    const ids = [`CU-${randomUUID()}`];
    const resumeFrom = new Date("2026-10-23T08:00:00.000Z");
    listOrders.mockResolvedValue({ orders: ids.map(sale), resumeFrom });
    const since = "2026-10-20T00:00:00.000Z";

    await processWebhook(catchUpJob(since));

    expect(await ordersOf(ids)).toHaveLength(1);
    expect(requestCatchUp).toHaveBeenCalledWith({
      storeConnectionId: storeId,
      since,
      resumeFrom: resumeFrom.toISOString(),
      round: 1,
    });
  });

  it("reads a later round from where the last one stopped and ends when nothing is left", async () => {
    listOrders.mockResolvedValue({ orders: [], resumeFrom: null });
    const resumeFrom = "2026-10-23T08:00:00.000Z";

    await processWebhook(catchUpJob("2026-10-20T00:00:00.000Z", { resumeFrom, round: 1 }));

    expect(listOrders).toHaveBeenCalledWith(expect.anything(), new Date(resumeFrom));
    expect(requestCatchUp).not.toHaveBeenCalled();
  });

  it("stops a read that cannot move on instead of scheduling it forever", async () => {
    const since = "2026-10-20T00:00:00.000Z";
    listOrders.mockResolvedValue({ orders: [], resumeFrom: new Date(since) });

    await processWebhook(catchUpJob(since));

    expect(requestCatchUp).not.toHaveBeenCalled();
  });

  it("reads nothing when the store lost its access again before the job ran", async () => {
    await database
      .update(schema.storeConnections)
      .set({ status: "expired" })
      .where(eq(schema.storeConnections.id, storeId));
    try {
      expect(await processWebhook(catchUpJob("2026-10-22T00:00:00.000Z"))).toBe("unknown_store");
      expect(listOrders).not.toHaveBeenCalled();
    } finally {
      await database
        .update(schema.storeConnections)
        .set({ status: "connected" })
        .where(eq(schema.storeConnections.id, storeId));
    }
  });

  it("checks the sales notified while the store had no access, once", async () => {
    const externalOrderId = `CU-HELD-${randomUUID()}`;
    const held = await holdSaleEvent(externalOrderId);
    listOrders.mockResolvedValue({ orders: [], resumeFrom: null });

    await processWebhook(catchUpJob(minutesBefore(held.receivedAt, 1)));

    expect(await ordersOf([externalOrderId])).toHaveLength(1);
    expect(await noteOf(held.id)).toBeNull();

    fetchOrder.mockClear();

    await processWebhook(catchUpJob(minutesBefore(held.receivedAt, 2)));

    expect(fetchOrder).not.toHaveBeenCalled();
  });

  it("keeps checking the other held sales when the marketplace refuses one for good", async () => {
    const failingOrderId = `CU-HELD-FAIL-${randomUUID()}`;
    const savedOrderId = `CU-HELD-OK-${randomUUID()}`;
    const failing = await holdSaleEvent(failingOrderId);
    const saved = await holdSaleEvent(savedOrderId);
    listOrders.mockResolvedValue({ orders: [], resumeFrom: null });
    fetchOrder.mockImplementation(async (credentials, resource) => {
      if (resource === failing.resource) {
        throw marketplaceError("Pedido não encontrado no Mercado Livre", {
          retryable: false,
          status: 404,
        });
      }
      return fetchFromMockMarketplace(credentials, resource);
    });

    await processWebhook(catchUpJob(minutesBefore(failing.receivedAt, 1)));

    expect(await ordersOf([failingOrderId])).toHaveLength(0);
    expect(await noteOf(failing.id)).toBe("Pedido não encontrado no Mercado Livre");
    expect(await ordersOf([savedOrderId])).toHaveLength(1);
    expect(await noteOf(saved.id)).toBeNull();
  });

  // Regression (production audit, 01/12/2026): a Shopee order in TO_RETURN or IN_CANCEL failed
  // the whole catch-up, so the other held sales were never checked.
  it("closes a held sale under a return review with a note and checks the others", async () => {
    const reviewedOrderId = `CU-HELD-REVIEW-${randomUUID()}`;
    const savedOrderId = `CU-HELD-AFTER-REVIEW-${randomUUID()}`;
    // Held events are checked newest first: the reviewed one comes before the saved one.
    const saved = await holdSaleEvent(savedOrderId);
    const reviewed = await holdSaleEvent(reviewedOrderId);
    listOrders.mockResolvedValue({ orders: [], resumeFrom: null });
    fetchOrder.mockImplementation(async (credentials, resource) => {
      if (resource === reviewed.resource) {
        throw marketplaceError("A Shopee ainda está analisando a devolução deste pedido.", {
          retryable: true,
          causes: [ORDER_UNDER_REVIEW_CAUSE],
        });
      }
      return fetchFromMockMarketplace(credentials, resource);
    });

    await expect(processWebhook(catchUpJob(minutesBefore(saved.receivedAt, 1)))).resolves.toBe(
      "orders_caught_up",
    );

    expect(await ordersOf([reviewedOrderId])).toHaveLength(0);
    expect(await noteOf(reviewed.id)).toBe(ORDER_UNDER_REVIEW_NOTE);
    expect(await ordersOf([savedOrderId])).toHaveLength(1);
    expect(await noteOf(saved.id)).toBeNull();
  });

  it("records the return reviews that started while the store had no access", async () => {
    const listedOrderId = `CU-RETURN-LISTED-${randomUUID()}`;
    const heldOrderId = `CU-RETURN-HELD-${randomUUID()}`;
    const orderedAt = new Date(NOW.getTime() - ONE_MINUTE_IN_MS);
    await database.insert(schema.orders).values(
      [listedOrderId, heldOrderId].map((externalOrderId) => ({
        tenantId: tenants.first,
        storeConnectionId: storeId,
        externalOrderId,
        status: "delivered" as const,
        totalCents: 4990,
        orderedAt,
      })),
    );
    const held = await holdSaleEvent(heldOrderId, heldOrderId);
    listOrders.mockResolvedValue({
      orders: [],
      returnsUnderReview: [listedOrderId],
      resumeFrom: null,
    });
    fetchOrder.mockRejectedValue(
      marketplaceError("A Shopee ainda está analisando a devolução deste pedido.", {
        retryable: true,
        causes: [ORDER_UNDER_REVIEW_CAUSE, RETURN_UNDER_REVIEW_CAUSE],
      }),
    );

    await processWebhook(catchUpJob(minutesBefore(held.receivedAt, 1)));

    const reviewed = await database
      .select({ startedAt: schema.orders.returnReviewStartedAt })
      .from(schema.orders)
      .where(inArray(schema.orders.externalOrderId, [listedOrderId, heldOrderId]));
    expect(reviewed).toEqual([{ startedAt: expect.any(Date) }, { startedAt: expect.any(Date) }]);
  });

  // Regression (production audit, 01/12/2026): one held sale failing for a reason worth retrying
  // stopped the check, so the held sales after it were never checked.
  it("checks the other held sales when one fails for a reason worth retrying, then fails the job", async () => {
    const failingOrderId = `CU-HELD-BLIP-${randomUUID()}`;
    const savedOrderId = `CU-HELD-AFTER-BLIP-${randomUUID()}`;
    // Held events are checked newest first: the failing one comes before the saved one.
    const saved = await holdSaleEvent(savedOrderId);
    const failing = await holdSaleEvent(failingOrderId);
    const outage = marketplaceError("Shopee fora do ar", { retryable: true, status: 503 });
    listOrders.mockResolvedValue({ orders: [], resumeFrom: null });
    fetchOrder.mockImplementation(async (credentials, resource) => {
      if (resource === failing.resource) {
        throw outage;
      }
      return fetchFromMockMarketplace(credentials, resource);
    });

    const catchUp = processWebhook(catchUpJob(minutesBefore(saved.receivedAt, 1)));

    await expect(catchUp).rejects.toBe(outage);
    expect(await noteOf(failing.id)).toBe(heldEventNote(storeId));
    expect(await ordersOf([savedOrderId])).toHaveLength(1);
    expect(await noteOf(saved.id)).toBeNull();
    // Closed here so a later test's catch-up does not pick this event up again.
    await markWebhookProcessed(database, failing.id);
  });

  // Regression (review, 29/10/2026): a rate limit or outage while re-checking closed the held
  // event with a new note, so no retry or later reconnection ever checked it again.
  it.each([
    {
      failure: "an outage",
      error: marketplaceError("Mercado Livre fora do ar", { retryable: true, status: 503 }),
    },
    { failure: "a refused token", error: marketplaceAuthError() },
  ])("leaves a held sale held and fails the job on $failure", async ({ error }) => {
    const held = await holdSaleEvent(`CU-HELD-RETRY-${randomUUID()}`);
    const heldProcessedAt = await processedAtOf(held.id);
    listOrders.mockResolvedValue({ orders: [], resumeFrom: null });
    fetchOrder.mockRejectedValue(error);
    vi.setSystemTime(new Date(NOW.getTime() + ONE_MINUTE_IN_MS));

    const catchUp = processWebhook(catchUpJob(minutesBefore(held.receivedAt, 1)));

    await expect(catchUp).rejects.toBe(error);
    expect(await noteOf(held.id)).toBe(heldEventNote(storeId));
    expect(await processedAtOf(held.id)).toEqual(heldProcessedAt);
    // Closed here so a later test's catch-up does not pick this event up again.
    await markWebhookProcessed(database, held.id);
  });
});

function minutesBefore(date: Date, minutes: number): string {
  return new Date(date.getTime() - minutes * ONE_MINUTE_IN_MS).toISOString();
}

async function setStoreStatus(status: "connected" | "expired") {
  await database
    .update(schema.storeConnections)
    .set({ status })
    .where(eq(schema.storeConnections.id, storeId));
}

/**
 * A sale notified while the store had no access: the event is closed with the held note and the
 * store is connected again, ready for the catch-up. Returns the database's receive time.
 */
function mockResource(externalOrderId: string): string {
  return encodeMockOrderResource({ ...sale(externalOrderId), orderedAt: NOW.toISOString() });
}

/** `resource` is what the notice names; Shopee names the order by its own number. */
async function holdSaleEvent(externalOrderId: string, resource = mockResource(externalOrderId)) {
  const recorded = await recordWebhookEvent(database, {
    marketplace: "mock",
    externalEventId: randomUUID(),
    topic: "orders",
    rawPayload: { shopId, resource },
    signatureValid: true,
  });
  if (recorded.status !== "created") {
    throw new Error(`Webhook event not created for order ${externalOrderId}`);
  }
  eventIds.push(recorded.id);
  await setStoreStatus("expired");
  const outcome = await processWebhook({
    data: { webhookEventId: recorded.id },
    attemptsMade: 0,
    maxAttempts: 5,
  });
  await setStoreStatus("connected");
  expect(outcome).toBe("awaiting_reconnection");
  const event = await database.query.webhookEvents.findFirst({
    where: eq(schema.webhookEvents.id, recorded.id),
    columns: { receivedAt: true },
  });
  if (event === undefined) {
    throw new Error(`Webhook event ${recorded.id} not found`);
  }
  return { id: recorded.id, resource, receivedAt: event.receivedAt };
}

async function processedAtOf(webhookEventId: string) {
  const event = await database.query.webhookEvents.findFirst({
    where: eq(schema.webhookEvents.id, webhookEventId),
    columns: { processedAt: true },
  });
  return event?.processedAt;
}

async function noteOf(webhookEventId: string) {
  const event = await database.query.webhookEvents.findFirst({
    where: eq(schema.webhookEvents.id, webhookEventId),
    columns: { error: true },
  });
  return event?.error;
}
