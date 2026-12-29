import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  ensureManualStore,
  recordManualOrder,
  startCancelRequests,
} from "@sellbridge/database/repositories";
import {
  type MarketplaceOrder,
  type MarketplaceOrderBatch,
  sealShippingAddress,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublishedTestTarget,
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { type AutoForwardDependencies, createAutoForwardProcessor } from "./order-auto-forward.ts";
import { saveMarketplaceOrder } from "./order-intake.ts";
import { createWebhookEventProcessor } from "./webhook-event.ts";

// Regression (27/12/2026): a sale from before the store was connected, or one the reseller had
// already sent while the store was disconnected, went to the supplier and shipped twice.

const environment = createWorkerTestEnvironment();
const { database, cipher } = environment;
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const PUBLISHED_AD = "OLD-PUBLISHED";
const LINKED_AD = "OLD-LINKED";
const OWN_AD = "OLD-OWN";
const address = {
  recipient: "Maria Silva",
  street: "Rua das Acácias",
  number: "321",
  complement: "",
  neighborhood: "Centro",
  city: "Campinas",
  state: "SP",
  postalCode: "13010-000",
};

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
const readMercadoLivreParcel = vi.fn<AutoForwardDependencies["readMercadoLivreParcel"]>();
const readShopeeParcelStage = vi.fn<AutoForwardDependencies["readShopeeParcelStage"]>();
const listOrders =
  vi.fn<(credentials: StoreCredentials, since: Date) => Promise<MarketplaceOrderBatch>>();

const forward = createAutoForwardProcessor({
  database,
  cipher,
  readMercadoLivreParcel,
  readShopeeParcelStage,
  sendEmail: async () => {},
  appUrl: "https://app.sellbridge.test",
  enabled: true,
});

/** The real forward, run at once instead of from its queue. */
async function requestAutoForward(orderId: string): Promise<void> {
  await forward({ data: { orderId }, attemptsMade: 0, maxAttempts: 5 });
}

const intake = { database, cipher, requestStockSync: async () => {}, requestAutoForward };
const processWebhook = createWebhookEventProcessor({
  ...intake,
  acquireRateLimit: async () => {},
  requestCatchUp: async () => {},
  connectors: {
    ...environment.connectors,
    mercado_livre: { ...environment.connectors.mercado_livre, listOrders },
    shopee: { ...environment.connectors.shopee, listOrders },
  },
});

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY_IN_MS);
}

/** A store connected ten days ago, with one ad published here and one of the reseller's own tied. */
async function connectedStore(
  marketplace: "mercado_livre" | "shopee" = "mercado_livre",
  tenantId = tenants.first,
) {
  const created = await createTestStore(environment, tenantId);
  const [store] = await database
    .update(schema.storeConnections)
    .set({ marketplace, connectedAt: daysAgo(10) })
    .where(eq(schema.storeConnections.id, created.id))
    .returning();
  if (store === undefined) throw new Error("loja de teste");
  await createPublishedTestTarget(database, {
    tenantId,
    productId: catalog.productId,
    storeId: store.id,
    title: "Vestido",
    externalId: PUBLISHED_AD,
  });
  await database.insert(schema.marketplaceListingLinks).values({
    tenantId,
    storeConnectionId: store.id,
    externalListingId: LINKED_AD,
    supplierProductId: catalog.productId,
  });
  return store;
}

function sale(orderedAt: Date, externalListingId = PUBLISHED_AD): MarketplaceOrder {
  return {
    externalOrderId: `OLD-${randomUUID()}`,
    status: "paid",
    totalCents: 4990,
    marketplaceFeeCents: 700,
    buyerName: "Comprador",
    orderedAt,
    items: [{ externalListingId, title: "Vestido", quantity: 1, unitPriceCents: 4990 }],
  };
}

async function reconnect(storeId: string, orders: MarketplaceOrder[]): Promise<void> {
  listOrders.mockResolvedValue({ orders, resumeFrom: null });
  await processWebhook({
    data: { storeConnectionId: storeId, since: daysAgo(10).toISOString() },
    attemptsMade: 0,
    maxAttempts: 5,
  });
}

/** The buyer asked to cancel an hour ago and the marketplace has not decided. */
async function askToCancel(storeId: string, externalOrderId: string): Promise<number> {
  const now = new Date(Date.now() - 60 * 60 * 1000);
  return startCancelRequests(database, {
    storeConnectionId: storeId,
    externalOrderIds: [externalOrderId],
    now,
  });
}

async function openRequest(externalOrderId: string): Promise<boolean> {
  const order = await database.query.orders.findFirst({
    where: eq(schema.orders.externalOrderId, externalOrderId),
    columns: { cancelRequestedAt: true },
  });
  return (order?.cancelRequestedAt ?? null) !== null;
}

async function storedSale(storeId: string, externalOrderId: string) {
  const [order] = await database
    .select({ id: schema.orders.id, status: schema.orders.status })
    .from(schema.orders)
    .where(
      and(
        eq(schema.orders.storeConnectionId, storeId),
        eq(schema.orders.externalOrderId, externalOrderId),
      ),
    );
  if (order === undefined) return null;
  const parcels = await database.$count(
    schema.orderShipments,
    eq(schema.orderShipments.orderId, order.id),
  );
  return { status: order.status, parcels };
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 2);
  catalog = await createTestProduct(database, { sku: "OLD-1", title: "Vestido", stock: 100 });
  await database
    .update(schema.suppliers)
    .set({ contactEmail: "pedidos@fornecedor-old.test" })
    .where(eq(schema.suppliers.id, catalog.supplierId));
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

beforeEach(() => {
  readMercadoLivreParcel.mockReset();
  readMercadoLivreParcel.mockResolvedValue({ stage: "waiting", address });
  readShopeeParcelStage.mockReset();
  readShopeeParcelStage.mockResolvedValue("waiting");
  listOrders.mockReset();
});

describe("a sale from before the store's first connection", () => {
  it("stays out when it changes on the marketplace, even from an ad tied to a product", async () => {
    const store = await connectedStore();
    const old = sale(daysAgo(15), LINKED_AD);

    const saved = await saveMarketplaceOrder(intake, store, old, { storeConnectionId: store.id });

    expect(saved).toBeNull();
    expect(await storedSale(store.id, old.externalOrderId)).toBeNull();
  });

  it("does not go to the supplier when it was stored before such sales stayed out", async () => {
    const store = await connectedStore();
    const old = sale(daysAgo(15), LINKED_AD);
    const [order] = await database
      .insert(schema.orders)
      .values({
        tenantId: store.tenantId,
        storeConnectionId: store.id,
        externalOrderId: old.externalOrderId,
        status: "pending",
        totalCents: old.totalCents,
        orderedAt: old.orderedAt,
      })
      .returning({ id: schema.orders.id });
    if (order === undefined) throw new Error("pedido de teste");
    await database.insert(schema.orderItems).values({
      tenantId: store.tenantId,
      orderId: order.id,
      supplierProductId: catalog.productId,
      title: "Vestido",
      quantity: 1,
      unitPriceCents: 4990,
      unitCostCents: 2000,
    });

    await saveMarketplaceOrder(intake, store, old, { storeConnectionId: store.id });

    expect(await storedSale(store.id, old.externalOrderId)).toEqual({ status: "paid", parcels: 0 });
  });

  it("still becomes the store's when the reseller had typed it by hand", async () => {
    const store = await connectedStore("shopee");
    const old = sale(daysAgo(15), LINKED_AD);
    const manualStoreId = await ensureManualStore(database, store.tenantId, "shopee");
    await recordManualOrder(database, store.tenantId, manualStoreId, {
      externalOrderId: old.externalOrderId,
      buyerName: "Comprador",
      orderedAt: old.orderedAt,
      marketplaceFeeCents: 0,
      items: [
        {
          supplierProductId: catalog.productId,
          title: "Vestido",
          quantity: 1,
          unitPriceCents: old.totalCents,
          costCents: 2000,
        },
      ],
    });

    const saved = await saveMarketplaceOrder(intake, store, old, { storeConnectionId: store.id });

    expect(saved?.status).toBe("updated");
    expect(await storedSale(store.id, old.externalOrderId)).not.toBeNull();
  });
});

describe("a sale made while the store was disconnected", () => {
  it("goes to the supplier once when it is paid and nobody sent it", async () => {
    const store = await connectedStore();
    const missed = sale(daysAgo(4));

    await reconnect(store.id, [missed]);
    await reconnect(store.id, [missed]);

    expect(await storedSale(store.id, missed.externalOrderId)).toEqual({
      status: "paid",
      parcels: 1,
    });
  });

  it.each(["shipped", "delivered"] as const)(
    "counts as %s, without a supplier, when the reseller already sent it",
    async (stage) => {
      const store = await connectedStore();
      const sent = sale(daysAgo(6));
      readMercadoLivreParcel.mockResolvedValue({ stage, address });

      await reconnect(store.id, [sent]);
      // Mercado Livre keeps answering "paid" after the parcel left.
      await reconnect(store.id, [sent]);

      expect(await storedSale(store.id, sent.externalOrderId)).toEqual({
        status: stage,
        parcels: 0,
      });
    },
  );

  it("stays shipped when Mercado Livre sends the order again as paid", async () => {
    const store = await connectedStore();
    const sent = sale(daysAgo(6));
    readMercadoLivreParcel.mockResolvedValue({ stage: "shipped", address });
    await reconnect(store.id, [sent]);

    // Without the forward that would settle it again: the save alone must keep the status.
    const withoutForward = { ...intake, requestAutoForward: async () => {} };
    await saveMarketplaceOrder(withoutForward, store, sent, { storeConnectionId: store.id });

    expect(await storedSale(store.id, sent.externalOrderId)).toEqual({
      status: "shipped",
      parcels: 0,
    });
  });

  it.each(["mercado_livre", "shopee"] as const)(
    "waits for the reseller when its %s label was already issued elsewhere",
    async (marketplace) => {
      const store = await connectedStore(marketplace);
      const labelled = sale(daysAgo(2));
      readMercadoLivreParcel.mockResolvedValue({ stage: "handled", address });
      readShopeeParcelStage.mockResolvedValue("handled");

      await reconnect(store.id, [{ ...labelled, shippingAddress: address }]);

      expect(await storedSale(store.id, labelled.externalOrderId)).toEqual({
        status: "paid",
        parcels: 0,
      });
    },
  );

  it("never reaches a supplier when it came from an ad SellBridge does not know", async () => {
    const store = await connectedStore();
    const own = sale(daysAgo(3), OWN_AD);

    await reconnect(store.id, [own]);

    expect(readMercadoLivreParcel).not.toHaveBeenCalled();
    expect(await storedSale(store.id, own.externalOrderId)).toEqual({ status: "paid", parcels: 0 });
  });

  it("stays out when another account that had the shop already has the sale", async () => {
    const [, secondTenant] = tenants.ids;
    if (secondTenant === undefined) throw new Error("segunda conta de teste");
    const other = await connectedStore("mercado_livre", secondTenant);
    const kept = sale(daysAgo(3));
    await saveMarketplaceOrder(intake, other, kept, { storeConnectionId: other.id });
    await database
      .update(schema.storeConnections)
      .set({ status: "disconnected" })
      .where(eq(schema.storeConnections.id, other.id));
    const store = await connectedStore();
    await database
      .update(schema.storeConnections)
      .set({ externalShopId: other.externalShopId })
      .where(eq(schema.storeConnections.id, store.id));

    await reconnect(store.id, [kept]);

    expect(await storedSale(other.id, kept.externalOrderId)).toMatchObject({ parcels: 1 });
    expect(await storedSale(store.id, kept.externalOrderId)).toBeNull();
  });
});

describe("a sale whose buyer asked to cancel", () => {
  it("does not go to the supplier once released when it is older than the connection", async () => {
    const store = await connectedStore("shopee");
    const old = sale(daysAgo(15), LINKED_AD);
    const [order] = await database
      .insert(schema.orders)
      .values({
        tenantId: store.tenantId,
        storeConnectionId: store.id,
        externalOrderId: old.externalOrderId,
        status: "paid",
        totalCents: old.totalCents,
        orderedAt: old.orderedAt,
        shippingAddressEnc: sealShippingAddress(cipher, address),
      })
      .returning({ id: schema.orders.id });
    if (order === undefined) throw new Error("pedido de teste");
    await database.insert(schema.orderItems).values({
      tenantId: store.tenantId,
      orderId: order.id,
      supplierProductId: catalog.productId,
      title: "Vestido",
      quantity: 1,
      unitPriceCents: 4990,
      unitCostCents: 2000,
    });
    await askToCancel(store.id, old.externalOrderId);

    await reconnect(store.id, [{ ...old, shippingAddress: address }]);

    expect(await openRequest(old.externalOrderId)).toBe(false);
    expect(await storedSale(store.id, old.externalOrderId)).toEqual({ status: "paid", parcels: 0 });
  });

  it("stays out when it is older than the connection and was never stored", async () => {
    const store = await connectedStore("shopee");
    const old = sale(daysAgo(15), LINKED_AD);
    listOrders.mockResolvedValue({
      orders: [],
      cancelRequests: [old.externalOrderId],
      resumeFrom: null,
    });

    await processWebhook({
      data: { storeConnectionId: store.id, since: daysAgo(10).toISOString() },
      attemptsMade: 0,
      maxAttempts: 5,
    });

    expect(await storedSale(store.id, old.externalOrderId)).toBeNull();
  });

  it("waits for the decision, then goes to the supplier only once", async () => {
    const store = await connectedStore("shopee");
    const recent = { ...sale(daysAgo(2)), shippingAddress: address };
    const waiting = { ...intake, requestAutoForward: async () => {} };
    await saveMarketplaceOrder(waiting, store, recent, { storeConnectionId: store.id });
    await askToCancel(store.id, recent.externalOrderId);
    const order = await database.query.orders.findFirst({
      where: eq(schema.orders.externalOrderId, recent.externalOrderId),
    });
    await requestAutoForward(order?.id ?? "");
    const during = await storedSale(store.id, recent.externalOrderId);

    // The notice of the decision, the reconnection and a repeated notice all ask for the forward.
    await saveMarketplaceOrder(intake, store, recent, { storeConnectionId: store.id });
    await reconnect(store.id, [recent]);
    await saveMarketplaceOrder(intake, store, recent, { storeConnectionId: store.id });

    expect(during).toEqual({ status: "paid", parcels: 0 });
    expect(await storedSale(store.id, recent.externalOrderId)).toEqual({
      status: "paid",
      parcels: 1,
    });
  });
});

describe("a Shopee sale whose store lost its access before the forward", () => {
  it("waits for another try instead of guessing that nobody sent it", async () => {
    const store = await connectedStore("shopee");
    const recent = sale(daysAgo(1));
    await database.insert(schema.orders).values({
      tenantId: store.tenantId,
      storeConnectionId: store.id,
      externalOrderId: recent.externalOrderId,
      status: "paid",
      totalCents: recent.totalCents,
      orderedAt: recent.orderedAt,
      shippingAddressEnc: sealShippingAddress(cipher, address),
    });
    const order = await database.query.orders.findFirst({
      where: eq(schema.orders.externalOrderId, recent.externalOrderId),
    });
    if (order === undefined) throw new Error("pedido de teste");
    await database.insert(schema.orderItems).values({
      tenantId: store.tenantId,
      orderId: order.id,
      supplierProductId: catalog.productId,
      title: "Vestido",
      quantity: 1,
      unitPriceCents: 4990,
      unitCostCents: 2000,
    });
    await database
      .update(schema.storeConnections)
      .set({ status: "expired" })
      .where(eq(schema.storeConnections.id, store.id));

    await expect(requestAutoForward(order.id)).rejects.toThrow(/no access/);

    expect(await storedSale(store.id, recent.externalOrderId)).toMatchObject({ parcels: 0 });
  });
});
