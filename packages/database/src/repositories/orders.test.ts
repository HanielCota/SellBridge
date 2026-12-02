import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiEvents,
  listingTargets,
  orderAdjustments,
  orderItems,
  orders,
  supplierProducts,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { findTargetsNeedingSync, markTargetSynced } from "./listing-sync.ts";
import { createListingWithTargets, markTargetPublished } from "./listings.ts";
import { billingUsage } from "./billing.ts";
import { recordManualOrder, upsertMarketplaceOrder } from "./orders.ts";
import { ensureManualStore, listStoreConnections, upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let catalog: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let tenantA = "";
let tenantB = "";
let productId = "";
let storeA = "";

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  ({ tenantA, tenantB } = tenants);
  catalog = await createTestSupplierProduct(database, {
    sku: "F4",
    title: "Produto F4",
    costCents: 1500,
    suggestedPriceCents: 3990,
    stock: 8,
  });
  productId = catalog.productId;
  storeA = (await upsertStoreConnection(database, testStoreInput(tenantA, `shop-${tenantA}`))).id;
});

function incomingOrder(status: "pending" | "paid" | "cancelled", orderedAt: Date) {
  return {
    externalOrderId: `ORD-${randomUUID()}`,
    status,
    totalCents: 3990,
    marketplaceFeeCents: 0,
    buyerName: null,
    orderedAt,
    items: [],
  };
}

async function paidAt(orderId: string): Promise<Date | null | undefined> {
  const order = await database.query.orders.findFirst({ where: eq(orders.id, orderId) });
  return order?.paidAt;
}

async function reversedAt(orderId: string): Promise<Date | null | undefined> {
  const order = await database.query.orders.findFirst({ where: eq(orders.id, orderId) });
  return order?.reversedAt;
}

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

describe("marketplace orders and sync", () => {
  it("upserts orders idempotently and links our listing and cost", async () => {
    const created = await createListingWithTargets(
      database,
      tenantA,
      {
        supplierProductId: productId,
        title: "Anúncio F4",
        description: "Descrição",
        priceCents: 3990,
      },
      [storeA],
    );
    const [targetId] = created.targetIds;
    if (!targetId) {
      throw new Error("destino");
    }
    await markTargetPublished(database, targetId, { externalId: "EXT-F4", externalUrl: null });

    const incoming = {
      externalOrderId: `ORD-${randomUUID()}`,
      status: "paid" as const,
      totalCents: 7980,
      marketplaceFeeCents: 1100,
      buyerName: "Comprador",
      orderedAt: new Date(),
      items: [
        { externalListingId: "EXT-F4", title: "Anúncio F4", quantity: 2, unitPriceCents: 3990 },
        {
          externalListingId: "OUTRO",
          title: "Item de outro sistema",
          quantity: 1,
          unitPriceCents: 0,
        },
      ],
    };
    const first = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
    const second = await upsertMarketplaceOrder(database, tenantA, storeA, {
      ...incoming,
      status: "cancelled",
    });
    expect(first.status).toBe("created");
    // The cancel lets go of the one item of ours that was holding stock.
    expect(second).toEqual({
      status: "updated",
      orderId: first.orderId,
      previousStatus: "paid",
      orderStatus: "cancelled",
      stockMoves: 1,
    });

    const order = await database.query.orders.findFirst({ where: eq(orders.id, first.orderId) });
    expect(order?.status).toBe("cancelled");
    const items = await database
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, first.orderId));
    expect(items).toHaveLength(2);
    const ours = items.find((item) => item.title === "Anúncio F4");
    expect(ours).toMatchObject({ listingTargetId: targetId, unitCostCents: 1500 });
    expect(items.find((item) => item.title !== "Anúncio F4")?.unitCostCents).toBe(0);

    await expect(upsertMarketplaceOrder(database, tenantB, storeA, incoming)).rejects.toThrow(
      "outra conta",
    );
  });

  it("records order.created and order.status_changed only when the status changes", async () => {
    const externalOrderId = `ORD-${randomUUID()}`;
    const incoming = {
      externalOrderId,
      status: "paid" as const,
      totalCents: 5000,
      marketplaceFeeCents: 500,
      buyerName: null,
      orderedAt: new Date("2026-02-01T10:00:00Z"),
      items: [],
    };
    const eventsOfOrder = async () =>
      database
        .select({ type: apiEvents.type, data: apiEvents.data })
        .from(apiEvents)
        .where(
          and(
            eq(apiEvents.tenantId, tenantA),
            sql`${apiEvents.data} ->> 'externalOrderId' = ${externalOrderId}`,
          ),
        )
        .orderBy(apiEvents.sequence);

    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, totalCents: 5100 });
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "shipped" });

    const events = await eventsOfOrder();
    expect(events.map((event) => event.type)).toEqual(["order.created", "order.status_changed"]);
    expect(events[0]?.data).toEqual({
      orderId,
      externalOrderId,
      storeId: storeA,
      status: "paid",
      previousStatus: null,
      totalCents: 5000,
      orderedAt: "2026-02-01T10:00:00.000Z",
    });
    expect(events[1]?.data).toMatchObject({ status: "shipped", previousStatus: "paid" });
  });

  it.each(["pending", "paid", "shipped", "delivered"] as const)(
    "keeps an order cancelled when an older %s notification lands late",
    async (status) => {
      const incoming = {
        externalOrderId: `ORD-${randomUUID()}`,
        status: "paid" as const,
        totalCents: 5000,
        marketplaceFeeCents: 500,
        buyerName: null,
        orderedAt: new Date("2026-02-01T10:00:00Z"),
        items: [],
      };
      const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
      await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "cancelled" });
      // The job that fetched the order before the buyer cancelled writes last.
      await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status });

      const [row] = await database
        .select({ status: orders.status })
        .from(orders)
        .where(eq(orders.id, orderId));
      expect(row?.status).toBe("cancelled");
    },
  );

  it("keeps the cart an order was bought in when a later notification does not say it", async () => {
    const incoming = { ...incomingOrder("paid", new Date("2026-02-01T10:00:00Z")), packId: "9001" };

    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, packId: undefined });

    const stored = await database.query.orders.findFirst({ where: eq(orders.id, orderId) });
    expect(stored?.marketplacePackId).toBe("9001");
  });

  // Regression (production audit, 01/12/2026): a failed Shopee escrow read replaced the sale's
  // discounted total with the item prices' sum.
  it("keeps the confirmed total when a later read only has an estimate", async () => {
    const incoming = {
      ...incomingOrder("paid", new Date("2026-02-03T10:00:00Z")),
      totalCents: 9000,
    };

    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
    await upsertMarketplaceOrder(database, tenantA, storeA, {
      ...incoming,
      status: "shipped",
      totalCents: 10_000,
      totalIsEstimate: true,
    });
    const kept = await database.query.orders.findFirst({ where: eq(orders.id, orderId) });

    expect(kept?.totalCents).toBe(9000);
    expect(kept?.status).toBe("shipped");
  });

  it("corrects an estimated total once the channel confirms the discounted one", async () => {
    const incoming = {
      ...incomingOrder("paid", new Date("2026-02-04T10:00:00Z")),
      totalCents: 10_000,
      totalIsEstimate: true,
    };

    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
    const estimated = await database.query.orders.findFirst({ where: eq(orders.id, orderId) });
    await upsertMarketplaceOrder(database, tenantA, storeA, {
      ...incoming,
      totalCents: 9000,
      totalIsEstimate: false,
    });
    const corrected = await database.query.orders.findFirst({ where: eq(orders.id, orderId) });

    expect(estimated?.totalCents).toBe(10_000);
    expect(corrected?.totalCents).toBe(9000);
  });

  it("keeps the seller's shipping cost until a later notification reports a new one", async () => {
    const incoming = {
      ...incomingOrder("paid", new Date("2026-02-02T10:00:00Z")),
      sellerShippingCents: 819,
    };

    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
    await upsertMarketplaceOrder(database, tenantA, storeA, {
      ...incoming,
      sellerShippingCents: undefined,
    });
    const kept = await database.query.orders.findFirst({ where: eq(orders.id, orderId) });
    await upsertMarketplaceOrder(database, tenantA, storeA, {
      ...incoming,
      sellerShippingCents: 900,
    });
    const replaced = await database.query.orders.findFirst({ where: eq(orders.id, orderId) });

    expect(kept?.sellerShippingCents).toBe(819);
    expect(replaced?.sellerShippingCents).toBe(900);
  });

  it("takes two simultaneous first notifications of an order as one order", async () => {
    const incoming = {
      externalOrderId: `ORD-${randomUUID()}`,
      status: "paid" as const,
      totalCents: 5000,
      marketplaceFeeCents: 500,
      buyerName: null,
      orderedAt: new Date("2026-02-01T10:00:00Z"),
      items: [],
    };
    const results = await Promise.all([
      upsertMarketplaceOrder(database, tenantA, storeA, incoming),
      upsertMarketplaceOrder(database, tenantA, storeA, incoming),
    ]);
    expect(results.map((result) => result.status).toSorted()).toEqual(["created", "updated"]);
    expect(new Set(results.map((result) => result.orderId)).size).toBe(1);
  });

  it("keeps one marketplace refund per order, at the latest total", async () => {
    const incoming = {
      externalOrderId: `ORD-${randomUUID()}`,
      status: "paid" as const,
      totalCents: 10_000,
      marketplaceFeeCents: 1200,
      buyerName: null,
      orderedAt: new Date(),
      items: [],
      refundedCents: 0,
    };
    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
    // A commission the supplier paid: entered by hand, never touched by the marketplace sync.
    await database
      .insert(orderAdjustments)
      .values({ tenantId: tenantA, orderId, type: "commission", amountCents: 300 });
    const adjustments = async () =>
      (
        await database
          .select({ type: orderAdjustments.type, amountCents: orderAdjustments.amountCents })
          .from(orderAdjustments)
          .where(eq(orderAdjustments.orderId, orderId))
      ).toSorted((left, right) => left.type.localeCompare(right.type));
    const sync = (status: "paid" | "returned" | "cancelled", refundedCents?: number) =>
      upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status, refundedCents });

    expect(await adjustments()).toEqual([{ type: "commission", amountCents: 300 }]);
    await sync("paid", 2000);
    await sync("paid", 2000);
    expect(await adjustments()).toEqual([
      { type: "commission", amountCents: 300 },
      { type: "refund", amountCents: 2000 },
    ]);
    await sync("paid", 3500);
    // Unknown (a source that does not report refunds): the last known total stays.
    await sync("paid");
    expect(await adjustments()).toEqual([
      { type: "commission", amountCents: 300 },
      { type: "refund", amountCents: 3500 },
    ]);
    // Returned: no revenue, so the money back is shown as a return, not taken off profit.
    await sync("returned", 3500);
    expect(await adjustments()).toEqual([
      { type: "commission", amountCents: 300 },
      { type: "return", amountCents: 3500 },
    ]);
    // Cancelled: there is no revenue to correct.
    await sync("cancelled", 10_000);
    expect(await adjustments()).toEqual([{ type: "commission", amountCents: 300 }]);
  });

  // Regression: a paid order held as pending for fraud risk kept its refund as a "refund", which
  // took R$ 100 off the profit of an order that counts no revenue.
  it("keeps no refund on an unpaid order, and writes it once the order is paid", async () => {
    const incoming = {
      externalOrderId: `ORD-${randomUUID()}`,
      status: "pending" as const,
      totalCents: 10_000,
      marketplaceFeeCents: 0,
      buyerName: null,
      orderedAt: new Date(),
      items: [],
      refundedCents: 10_000,
    };
    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
    const refunds = () =>
      database
        .select({ type: orderAdjustments.type, amountCents: orderAdjustments.amountCents })
        .from(orderAdjustments)
        .where(eq(orderAdjustments.orderId, orderId));

    expect(await refunds()).toEqual([]);
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "paid" });
    expect(await refunds()).toEqual([{ type: "refund", amountCents: 10_000 }]);
  });

  it("never moves a dispatched order back to pending, nor a delivered one back to shipped", async () => {
    const incoming = {
      externalOrderId: `ORD-${randomUUID()}`,
      status: "shipped" as const,
      totalCents: 3990,
      marketplaceFeeCents: 0,
      buyerName: null,
      orderedAt: new Date(),
      items: [],
    };
    const statusOf = async (orderId: string) =>
      (await database.query.orders.findFirst({ where: eq(orders.id, orderId) }))?.status;
    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);

    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "pending" });
    expect(await statusOf(orderId)).toBe("shipped");
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "delivered" });
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "shipped" });
    expect(await statusOf(orderId)).toBe("delivered");
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "pending" });
    expect(await statusOf(orderId)).toBe("delivered");
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "returned" });
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "pending" });
    expect(await statusOf(orderId)).toBe("returned");
    // A cancellation still overrides physical progress.
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "cancelled" });
    expect(await statusOf(orderId)).toBe("cancelled");
  });

  it("caps the marketplace refund at the order total", async () => {
    const incoming = {
      externalOrderId: `ORD-${randomUUID()}`,
      status: "paid" as const,
      totalCents: 10_000,
      marketplaceFeeCents: 0,
      buyerName: null,
      orderedAt: new Date(),
      items: [],
    };
    const refundOf = async (orderId: string) =>
      (
        await database
          .select({ amountCents: orderAdjustments.amountCents })
          .from(orderAdjustments)
          .where(and(eq(orderAdjustments.orderId, orderId), eq(orderAdjustments.type, "refund")))
      ).map((row) => row.amountCents);
    // The buyer's shipping came back too: R$ 125,00 refunded on R$ 100,00 of items.
    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, {
      ...incoming,
      refundedCents: 12_500,
    });
    expect(await refundOf(orderId)).toEqual([10_000]);
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, refundedCents: 10_001 });
    expect(await refundOf(orderId)).toEqual([10_000]);
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, refundedCents: 9_999 });
    expect(await refundOf(orderId)).toEqual([9_999]);
  });

  it("dates the delivery on the first sync that sees it", async () => {
    const orderedAt = new Date("2026-01-05T12:00:00Z");
    const incoming = {
      externalOrderId: `ORD-${randomUUID()}`,
      status: "shipped" as const,
      totalCents: 3990,
      marketplaceFeeCents: 0,
      buyerName: null,
      orderedAt,
      items: [],
    };
    const deliveredAt = async (orderId: string) =>
      (await database.query.orders.findFirst({ where: eq(orders.id, orderId) }))?.deliveredAt;

    const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, incoming);
    expect(await deliveredAt(orderId)).toBeNull();

    const before = new Date();
    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "delivered" });
    const first = await deliveredAt(orderId);
    expect(first?.getTime()).toBeGreaterThanOrEqual(before.getTime());

    await upsertMarketplaceOrder(database, tenantA, storeA, { ...incoming, status: "delivered" });
    expect(await deliveredAt(orderId)).toEqual(first);

    const late = await upsertMarketplaceOrder(database, tenantA, storeA, {
      ...incoming,
      externalOrderId: `ORD-${randomUUID()}`,
      status: "delivered",
    });
    expect(await deliveredAt(late.orderId)).toEqual(orderedAt);
  });

  describe("payment date", () => {
    // 15 Nov 2026, 12:00 in Brazil.
    const NOW = new Date("2026-11-15T15:00:00Z");
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("dates an order that arrives paid by its order date", async () => {
      const orderedAt = new Date("2026-11-14T13:00:00Z");

      const { orderId } = await upsertMarketplaceOrder(
        database,
        tenantA,
        storeA,
        incomingOrder("paid", orderedAt),
      );

      expect(await paidAt(orderId)).toEqual(orderedAt);
    });

    it("keeps a paid order of a month already over out of that month", async () => {
      // 31 Oct 2026, 23:58 in Brazil, seen on 15 Nov.
      const orderedAt = new Date("2026-11-01T02:58:00Z");

      const { orderId } = await upsertMarketplaceOrder(
        database,
        tenantA,
        storeA,
        incomingOrder("paid", orderedAt),
      );

      expect(await paidAt(orderId)).toEqual(NOW);
    });

    it("dates the payment on the first sync that sees it and keeps it after a cancellation", async () => {
      const order = incomingOrder("pending", new Date("2026-10-30T13:00:00Z"));
      const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, order);
      expect(await paidAt(orderId)).toBeNull();

      await upsertMarketplaceOrder(database, tenantA, storeA, { ...order, status: "paid" });
      vi.setSystemTime(new Date("2026-11-20T15:00:00Z"));
      await upsertMarketplaceOrder(database, tenantA, storeA, { ...order, status: "cancelled" });

      expect(await paidAt(orderId)).toEqual(NOW);
    });

    it("dates the cancellation of a paid sale on the first sync that sees it", async () => {
      const order = incomingOrder("paid", new Date("2026-10-30T13:00:00Z"));
      const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, order);
      expect(await reversedAt(orderId)).toBeNull();
      const cancelledOn = new Date("2026-11-20T15:00:00Z");

      vi.setSystemTime(cancelledOn);
      await upsertMarketplaceOrder(database, tenantA, storeA, { ...order, status: "cancelled" });
      vi.setSystemTime(new Date("2026-11-25T15:00:00Z"));
      await upsertMarketplaceOrder(database, tenantA, storeA, { ...order, status: "cancelled" });

      expect(await reversedAt(orderId)).toEqual(cancelledOn);
    });

    it("never dates a reversal for an order cancelled before it was paid", async () => {
      const order = incomingOrder("pending", new Date("2026-11-14T13:00:00Z"));
      const { orderId } = await upsertMarketplaceOrder(database, tenantA, storeA, order);

      await upsertMarketplaceOrder(database, tenantA, storeA, { ...order, status: "cancelled" });

      expect(await reversedAt(orderId)).toBeNull();
    });
  });

  it("lists published listings whose stock or price changed", async () => {
    // The product is already listed on store A (first test): a second store sells it too.
    const otherStore = await upsertStoreConnection(
      database,
      testStoreInput(tenantA, `shop-sync-${tenantA}`),
    );
    const created = await createListingWithTargets(
      database,
      tenantA,
      {
        supplierProductId: productId,
        title: "Anúncio sync",
        description: "Descrição",
        priceCents: 4500,
      },
      [otherStore.id],
    );
    const [targetId] = created.targetIds;
    if (!targetId) {
      throw new Error("destino");
    }
    await markTargetPublished(database, targetId, { externalId: "EXT-SYNC", externalUrl: null });
    expect(
      (await findTargetsNeedingSync(database, 500)).map((target) => target.targetId),
    ).toContain(targetId);

    await markTargetSynced(database, targetId, { stock: 8, priceCents: 4500 });
    expect(
      (await findTargetsNeedingSync(database, 500)).map((target) => target.targetId),
    ).not.toContain(targetId);

    await database
      .update(supplierProducts)
      .set({ stock: 3 })
      .where(eq(supplierProducts.id, productId));
    const pending = (await findTargetsNeedingSync(database, 500)).find(
      (target) => target.targetId === targetId,
    );
    expect(pending).toMatchObject({ stock: 3, priceCents: 4500, externalId: "EXT-SYNC" });
    await database
      .update(listingTargets)
      .set({ status: "error" })
      .where(eq(listingTargets.id, targetId));
    expect(
      (await findTargetsNeedingSync(database, 500)).map((target) => target.targetId),
    ).not.toContain(targetId);
  });
});

describe("recordManualOrder", () => {
  it("records a paid order on the channel's manual store with the product cost and its stock", async () => {
    const storeId = await ensureManualStore(database, tenantB, "shopee");
    const [before] = await database
      .select({ reserved: supplierProducts.reservedStock })
      .from(supplierProducts)
      .where(eq(supplierProducts.id, productId));
    const externalOrderId = `SHOPEE-${randomUUID()}`;

    const result = await recordManualOrder(database, tenantB, storeId, {
      externalOrderId,
      buyerName: "Compradora Shopee",
      orderedAt: new Date("2026-11-11T21:00:00Z"),
      marketplaceFeeCents: 0,
      items: [
        {
          supplierProductId: productId,
          title: "Produto F4",
          quantity: 2,
          unitPriceCents: 3990,
          costCents: 1500,
        },
      ],
    });

    const [order] = await database.select().from(orders).where(eq(orders.id, result.orderId));
    expect(order).toMatchObject({
      status: "paid",
      totalCents: 7980,
      buyerName: "Compradora Shopee",
    });
    const items = await database
      .select({ productId: orderItems.supplierProductId, cost: orderItems.unitCostCents })
      .from(orderItems)
      .where(eq(orderItems.orderId, result.orderId));
    expect(items).toEqual([{ productId, cost: 1500 }]);
    const [after] = await database
      .select({ reserved: supplierProducts.reservedStock })
      .from(supplierProducts)
      .where(eq(supplierProducts.id, productId));
    expect((after?.reserved ?? 0) - (before?.reserved ?? 0)).toBe(2);
  });

  it("keeps the channel fee the reseller confirmed, so the profit counts it", async () => {
    const storeId = await ensureManualStore(database, tenantB, "shopee");

    const result = await recordManualOrder(database, tenantB, storeId, {
      externalOrderId: `SHOPEE-${randomUUID()}`,
      buyerName: "Compradora Shopee",
      orderedAt: new Date("2026-11-18T21:00:00Z"),
      marketplaceFeeCents: 2_496,
      items: [
        {
          supplierProductId: productId,
          title: "Produto F4",
          quantity: 2,
          unitPriceCents: 3990,
          costCents: 1500,
        },
      ],
    });

    const [order] = await database
      .select({ fee: orders.marketplaceFeeCents })
      .from(orders)
      .where(eq(orders.id, result.orderId));
    expect(order?.fee).toBe(2_496);
  });

  it("refuses a channel fee above the sale total", async () => {
    const storeId = await ensureManualStore(database, tenantB, "shopee");

    const recording = recordManualOrder(database, tenantB, storeId, {
      externalOrderId: `SHOPEE-${randomUUID()}`,
      buyerName: "Compradora Shopee",
      orderedAt: new Date("2026-11-18T21:00:00Z"),
      marketplaceFeeCents: 3_991,
      items: [
        {
          supplierProductId: productId,
          title: "Produto F4",
          quantity: 1,
          unitPriceCents: 3990,
          costCents: 1500,
        },
      ],
    });

    await expect(recording).rejects.toThrow(/from 0 to the total 3990, got 3991/);
  });

  it("refuses a second sale with the same number on the same channel", async () => {
    const storeId = await ensureManualStore(database, tenantB, "tiktok_shop");
    const sale = {
      externalOrderId: `TIKTOK-${randomUUID()}`,
      buyerName: "Comprador TikTok",
      orderedAt: new Date("2026-11-11T21:00:00Z"),
      marketplaceFeeCents: 0,
      items: [
        {
          supplierProductId: productId,
          title: "Produto F4",
          quantity: 1,
          unitPriceCents: 3990,
          costCents: 1500,
        },
      ],
    };
    await recordManualOrder(database, tenantB, storeId, sale);

    await expect(recordManualOrder(database, tenantB, storeId, sale)).rejects.toThrow(
      /Já existe uma venda com o número/,
    );
  });

  it("keeps manual stores off the store list and the plan's store count", async () => {
    const first = await ensureManualStore(database, tenantB, "shopee");

    const second = await ensureManualStore(database, tenantB, "shopee");

    expect(second).toBe(first);
    const listed = await listStoreConnections(database, tenantB);
    expect(listed.map((store) => store.id)).not.toContain(first);
    expect((await billingUsage(database, tenantB)).stores).toBe(listed.length);
  });
});
