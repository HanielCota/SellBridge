import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  listingTargets,
  orderItems,
  orderShipments,
  orders,
  storeConnections,
  supplierProducts,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  createTestUsers,
  testStoreInput,
} from "../testing/fixtures.ts";
import { findTargetsNeedingSync } from "./listing-sync.ts";
import { createListingWithTargets, markTargetPublished } from "./listings.ts";
import { type IncomingOrder, upsertMarketplaceOrder } from "./orders.ts";
import { listOperationalOrders } from "./fulfillment.ts";
import { reserveShortItems } from "./stock-reservations.ts";
import { syncOrderFromShipments } from "./fulfillment-status.ts";
import { clearNotifications, listNotificationEvents } from "./notifications.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
const cleanups: (() => Promise<void>)[] = [];

interface Seller {
  tenantId: string;
  storeId: string;
}

/** A supplier product with `stock` units, published by both resellers. */
async function sharedProduct(stock: number) {
  const sku = `R-${randomUUID().slice(0, 8)}`;
  const catalog = await createTestSupplierProduct(database, {
    sku,
    title: `Produto ${sku}`,
    costCents: 1500,
    suggestedPriceCents: 3990,
    stock,
  });
  cleanups.push(catalog.cleanup);
  const sellers: Seller[] = [];
  for (const tenantId of [tenants.tenantA, tenants.tenantB]) {
    const store = await upsertStoreConnection(
      database,
      testStoreInput(tenantId, `shop-${sku}-${tenantId}`),
    );
    const created = await createListingWithTargets(
      database,
      tenantId,
      {
        supplierProductId: catalog.productId,
        title: sku,
        description: "Descrição",
        priceCents: 3990,
      },
      [store.id],
    );
    const [targetId] = created.targetIds;
    if (!targetId) {
      throw new Error("destino");
    }
    await markTargetPublished(database, targetId, {
      externalId: `EXT-${sku}-${tenantId}`,
      externalUrl: null,
    });
    sellers.push({ tenantId, storeId: store.id });
  }
  const [first, second] = sellers;
  if (!first || !second) {
    throw new Error("revendedores");
  }
  return { productId: catalog.productId, supplierId: catalog.supplierId, sku, first, second };
}

/** Publishes `product` on `seller`'s store too, so one order can carry both products. */
async function alsoSoldBy(
  seller: Seller,
  product: { productId: string; sku: string },
  externalId: string,
) {
  const listing = await createListingWithTargets(
    database,
    seller.tenantId,
    {
      supplierProductId: product.productId,
      title: product.sku,
      description: "Descrição",
      priceCents: 3990,
    },
    [seller.storeId],
  );
  const [targetId] = listing.targetIds;
  if (!targetId) {
    throw new Error("destino");
  }
  await markTargetPublished(database, targetId, { externalId, externalUrl: null });
  return { externalListingId: externalId, title: product.sku, quantity: 1, unitPriceCents: 3990 };
}

function orderOf(
  seller: Seller,
  sku: string,
  input: { status: IncomingOrder["status"]; quantity: number },
): IncomingOrder {
  return {
    externalOrderId: `ORD-${randomUUID()}`,
    status: input.status,
    totalCents: 3990 * input.quantity,
    marketplaceFeeCents: 500,
    buyerName: "Comprador",
    orderedAt: new Date("2026-10-01T12:00:00Z"),
    items: [
      {
        externalListingId: `EXT-${sku}-${seller.tenantId}`,
        title: sku,
        quantity: input.quantity,
        unitPriceCents: 3990,
      },
    ],
  };
}

/** Shelf count and units held. */
async function shelfOf(productId: string): Promise<{ stock: number; reserved: number }> {
  const [row] = await database
    .select({ stock: supplierProducts.stock, reserved: supplierProducts.reservedStock })
    .from(supplierProducts)
    .where(eq(supplierProducts.id, productId));
  if (!row) {
    throw new Error("produto");
  }
  return row;
}

async function stateOf(orderId: string): Promise<string | undefined> {
  const [row] = await database
    .select({ state: orderItems.stockState })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));
  return row?.state;
}

async function sell(seller: Seller, order: IncomingOrder) {
  return upsertMarketplaceOrder(database, seller.tenantId, seller.storeId, order);
}

async function setShelf(productId: string, stock: number): Promise<void> {
  await database.update(supplierProducts).set({ stock }).where(eq(supplierProducts.id, productId));
}

function byName(first: string | undefined, second: string | undefined): number {
  return (first ?? "").localeCompare(second ?? "");
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
});

afterAll(async () => {
  await tenants.cleanup();
  for (const cleanup of cleanups) {
    await cleanup();
  }
  await database.$client.end();
});

describe("holding stock for paid orders", () => {
  it("holds the units when the order is paid, leaving the shelf count alone", async () => {
    const product = await sharedProduct(5);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 2 });
    const result = await sell(product.first, order);
    expect(await shelfOf(product.productId)).toEqual({ stock: 5, reserved: 2 });
    expect(await stateOf(result.orderId)).toBe("reserved");
  });

  it("waits for payment, then holds the units once", async () => {
    const product = await sharedProduct(5);
    const pending = orderOf(product.first, product.sku, { status: "pending", quantity: 1 });
    const result = await sell(product.first, pending);
    expect(await shelfOf(product.productId)).toEqual({ stock: 5, reserved: 0 });
    expect(await stateOf(result.orderId)).toBe("pending");

    await sell(product.first, { ...pending, status: "paid" });
    await sell(product.first, { ...pending, status: "paid" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 5, reserved: 1 });
  });

  it("gives the last unit to one of two simultaneous sales", async () => {
    const product = await sharedProduct(1);
    const [fromA, fromB] = await Promise.all([
      sell(product.first, orderOf(product.first, product.sku, { status: "paid", quantity: 1 })),
      sell(product.second, orderOf(product.second, product.sku, { status: "paid", quantity: 1 })),
    ]);
    expect(await shelfOf(product.productId)).toEqual({ stock: 1, reserved: 1 });
    const states = [await stateOf(fromA.orderId), await stateOf(fromB.orderId)].toSorted(byName);
    expect(states).toEqual(["reserved", "short"]);
  });

  it("splits 3 units among 8 simultaneous sales: exactly 3 held", async () => {
    const product = await sharedProduct(3);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => {
        const seller = index % 2 === 0 ? product.first : product.second;
        return sell(seller, orderOf(seller, product.sku, { status: "paid", quantity: 1 }));
      }),
    );
    const states = await Promise.all(results.map((result) => stateOf(result.orderId)));
    expect(states.filter((state) => state === "reserved")).toHaveLength(3);
    expect(states.filter((state) => state === "short")).toHaveLength(5);
    expect(await shelfOf(product.productId)).toEqual({ stock: 3, reserved: 3 });
  });

  it("reallocates cancelled supplier holds to another seller without replaying their paid order", async () => {
    const product = await sharedProduct(5);
    const held = orderOf(product.first, product.sku, { status: "paid", quantity: 3 });
    await sell(product.first, held);
    const waiting = await sell(
      product.second,
      orderOf(product.second, product.sku, { status: "paid", quantity: 3 }),
    );
    expect(await stateOf(waiting.orderId)).toBe("short");
    expect(await shortageWarnings(product.second.tenantId)).toContain(waiting.orderId);

    const cancelled = await sell(product.first, { ...held, status: "cancelled" });
    expect(cancelled.stockMoves).toBe(2);
    expect(await stateOf(waiting.orderId)).toBe("reserved");
    expect(await shelfOf(product.productId)).toEqual({ stock: 5, reserved: 3 });
    expect(await shortageWarnings(product.second.tenantId)).not.toContain(waiting.orderId);
    const duplicate = await sell(product.first, { ...held, status: "cancelled" });
    expect(duplicate.stockMoves).toBe(0);
    expect(await shelfOf(product.productId)).toEqual({ stock: 5, reserved: 3 });
  });

  it("holds a short item once stock comes back", async () => {
    const product = await sharedProduct(0);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    const result = await sell(product.first, order);
    expect(await stateOf(result.orderId)).toBe("short");

    await setShelf(product.productId, 3);
    await sell(product.first, order);
    expect(await shelfOf(product.productId)).toEqual({ stock: 3, reserved: 1 });
    expect(await stateOf(result.orderId)).toBe("reserved");
  });

  it("forgets the shortage date once the units are held", async () => {
    const product = await sharedProduct(0);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    const result = await sell(product.first, order);
    const shortSinceOf = async () => {
      const [row] = await database
        .select({ shortSince: orderItems.shortSince })
        .from(orderItems)
        .where(eq(orderItems.orderId, result.orderId));
      return row?.shortSince ?? null;
    };
    expect(await shortSinceOf()).not.toBeNull();

    await setShelf(product.productId, 1);
    await reserveShortItems(database, [product.productId]);

    expect(await stateOf(result.orderId)).toBe("reserved");
    expect(await shortSinceOf()).toBeNull();
  });

  it("gives restocked units to the oldest shortage before anyone else", async () => {
    const product = await sharedProduct(0);
    const older = await sell(
      product.first,
      orderOf(product.first, product.sku, { status: "paid", quantity: 2 }),
    );
    const newer = await sell(
      product.second,
      orderOf(product.second, product.sku, { status: "paid", quantity: 2 }),
    );
    expect([await stateOf(older.orderId), await stateOf(newer.orderId)]).toEqual([
      "short",
      "short",
    ]);

    // The admin counts 3 units: only the first order fits, and nothing is left to offer.
    await setShelf(product.productId, 3);
    expect(await reserveShortItems(database, [product.productId])).toBe(1);
    expect(await stateOf(older.orderId)).toBe("reserved");
    expect(await stateOf(newer.orderId)).toBe("short");
    expect(await shelfOf(product.productId)).toEqual({ stock: 3, reserved: 2 });
    // A second pass changes nothing: one unit is still short of the second order's two.
    expect(await reserveShortItems(database, [product.productId])).toBe(0);
    expect(await reserveShortItems(database, [])).toBe(0);
  });

  it("keeps the supplier's last update date: a sale is not a new stock count", async () => {
    const product = await sharedProduct(5);
    const before = new Date("2026-10-01T09:00:00Z");
    await database
      .update(supplierProducts)
      .set({ updatedAt: before })
      .where(eq(supplierProducts.id, product.productId));
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    await sell(product.first, order);
    await sell(product.first, { ...order, status: "shipped" });
    await sell(product.first, { ...order, status: "returned" });
    const [row] = await database
      .select({ updatedAt: supplierProducts.updatedAt })
      .from(supplierProducts)
      .where(eq(supplierProducts.id, product.productId));
    expect(row?.updatedAt).toEqual(before);
  });

  it("keeps the hold when the admin re-enters the shelf count", async () => {
    const product = await sharedProduct(10);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 2 });
    await sell(product.first, order);
    // The supplier still has the 2 units on the shelf and reports 10 again.
    await setShelf(product.productId, 10);
    expect(await shelfOf(product.productId)).toEqual({ stock: 10, reserved: 2 });

    // Cancelling lets go of the hold without inventing units.
    await sell(product.first, { ...order, status: "cancelled" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 10, reserved: 0 });
  });
});

describe("units leaving and coming back", () => {
  it("takes held units off the shelf when the order ships", async () => {
    const product = await sharedProduct(5);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 2 });
    const result = await sell(product.first, order);
    await sell(product.first, { ...order, status: "shipped" });
    await sell(product.first, { ...order, status: "delivered" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 3, reserved: 0 });
    expect(await stateOf(result.orderId)).toBe("consumed");
  });

  it("takes held units off the shelf when the supplier marks the shipment sent", async () => {
    const product = await sharedProduct(5);
    const result = await sell(
      product.first,
      orderOf(product.first, product.sku, { status: "paid", quantity: 2 }),
    );
    await database.insert(orderShipments).values({
      tenantId: product.first.tenantId,
      orderId: result.orderId,
      supplierId: product.supplierId,
      status: "shipped",
      address: {
        recipient: "Comprador",
        street: "Rua A",
        number: "10",
        complement: "",
        neighborhood: "Centro",
        city: "Cidade",
        state: "SP",
        postalCode: "01001000",
      },
      items: [],
    });
    const [order] = await database.select().from(orders).where(eq(orders.id, result.orderId));
    if (!order) {
      throw new Error("pedido");
    }
    await syncOrderFromShipments(database, order);
    expect(await shelfOf(product.productId)).toEqual({ stock: 3, reserved: 0 });
    expect(await stateOf(result.orderId)).toBe("consumed");
  });

  it("counts a shipment beyond the shelf count and gives the same units back on cancel", async () => {
    const product = await sharedProduct(1);
    const order = orderOf(product.first, product.sku, { status: "delivered", quantity: 2 });
    await sell(product.first, order);
    // The supplier shipped 2 although our count said 1: the shelf owes one, nothing to sell.
    expect(await shelfOf(product.productId)).toEqual({ stock: -1, reserved: 0 });
    await sell(product.first, { ...order, status: "cancelled" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 1, reserved: 0 });
  });

  it("holds and lets go of every product of a multi-item order", async () => {
    const first = await sharedProduct(4);
    const second = await sharedProduct(4);
    const single = orderOf(first.first, first.sku, { status: "paid", quantity: 1 });
    const [itemA] = single.items;
    if (!itemA) {
      throw new Error("itens");
    }
    const itemB = {
      ...(await alsoSoldBy(first.first, second, `MULTI-${second.sku}`)),
      quantity: 3,
    };
    const order = {
      ...single,
      // The marketplace sends items in any order; locks must not depend on it.
      items: [itemB, itemA],
    };
    await sell(first.first, order);
    expect(await shelfOf(first.productId)).toEqual({ stock: 4, reserved: 1 });
    expect(await shelfOf(second.productId)).toEqual({ stock: 4, reserved: 3 });
    await sell(first.first, { ...order, status: "cancelled" });
    expect(await shelfOf(first.productId)).toEqual({ stock: 4, reserved: 0 });
    expect(await shelfOf(second.productId)).toEqual({ stock: 4, reserved: 0 });
  });

  it("lets go of the hold once when the order is cancelled, however often it is re-sent", async () => {
    const product = await sharedProduct(5);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 2 });
    const result = await sell(product.first, order);
    await sell(product.first, { ...order, status: "cancelled" });
    await sell(product.first, { ...order, status: "cancelled" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 5, reserved: 0 });
    expect(await stateOf(result.orderId)).toBe("released");

    // Released is final: a reopened order does not hold the stock again.
    await sell(product.first, { ...order, status: "paid" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 5, reserved: 0 });
  });

  it("leaves shipped units off the shelf when the order is returned", async () => {
    // The parcel goes back to the reseller's address: the supplier counts it when it arrives.
    const product = await sharedProduct(5);
    const order = orderOf(product.first, product.sku, { status: "delivered", quantity: 1 });
    const result = await sell(product.first, order);
    expect(await shelfOf(product.productId)).toEqual({ stock: 4, reserved: 0 });
    await sell(product.first, { ...order, status: "returned" });
    await sell(product.first, { ...order, status: "returned" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 4, reserved: 0 });
    expect(await stateOf(result.orderId)).toBe("released");
    // Closed for good: a later cancel does not put the units back either.
    await sell(product.first, { ...order, status: "cancelled" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 4, reserved: 0 });
  });

  it("closes a shortage on cancel without adding units that were never held", async () => {
    const product = await sharedProduct(0);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    const result = await sell(product.first, order);
    await sell(product.first, { ...order, status: "cancelled" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 0, reserved: 0 });
    expect(await stateOf(result.orderId)).toBe("released");
  });

  it("sends only the sellable units to the marketplaces", async () => {
    const product = await sharedProduct(5);
    await sell(product.first, orderOf(product.first, product.sku, { status: "paid", quantity: 2 }));
    const targets = await findTargetsNeedingSync(database, 100_000);
    const ours = targets.filter((target) => target.externalId.startsWith(`EXT-${product.sku}`));
    expect(ours.map((target) => target.stock)).toEqual([3, 3]);
  });

  it("keeps a safety margin out of what the marketplaces see", async () => {
    const product = await sharedProduct(5);
    await sell(product.first, orderOf(product.first, product.sku, { status: "paid", quantity: 2 }));
    const stockSent = async (safetyUnits: number) => {
      const targets = await findTargetsNeedingSync(database, 100_000, {
        safetyUnits,
        showcaseUnits: 0,
      });
      return targets
        .filter((target) => target.externalId.startsWith(`EXT-${product.sku}`))
        .map((target) => target.stock);
    };
    expect(await stockSent(2)).toEqual([1, 1]);
    expect(await stockSent(10)).toEqual([0, 0]);
  });
});

/** The first reseller sells on Shopee; the second keeps the simulated store. */
async function onShopeeAndMock(stock: number) {
  const product = await sharedProduct(stock);
  await database
    .update(storeConnections)
    .set({ marketplace: "shopee" })
    .where(eq(storeConnections.id, product.first.storeId));
  const shopeeExternalId = `EXT-${product.sku}-${product.first.tenantId}`;
  const mockExternalId = `EXT-${product.sku}-${product.second.tenantId}`;
  const stockSent = async (units: { safetyUnits: number; showcaseUnits: number }) => {
    const targets = await findTargetsNeedingSync(database, 100_000, units);
    const byExternalId = new Map(targets.map((target) => [target.externalId, target.stock]));
    return { shopee: byExternalId.get(shopeeExternalId), mock: byExternalId.get(mockExternalId) };
  };
  return { product, shopeeExternalId, stockSent };
}

describe("Shopee showcase units", () => {
  it("adds the showcase to Shopee only, on top of the real units", async () => {
    const { stockSent } = await onShopeeAndMock(50);
    expect(await stockSent({ safetyUnits: 0, showcaseUnits: 1000 })).toEqual({
      shopee: 1050,
      mock: 50,
    });
    expect(await stockSent({ safetyUnits: 0, showcaseUnits: 0 })).toEqual({ shopee: 50, mock: 50 });
  });

  it("sends 0 to Shopee once the real units run out, whatever the showcase", async () => {
    const { product, stockSent } = await onShopeeAndMock(2);
    await sell(product.first, orderOf(product.first, product.sku, { status: "paid", quantity: 2 }));
    expect(await stockSent({ safetyUnits: 0, showcaseUnits: 1000 })).toEqual({
      shopee: 0,
      mock: 0,
    });
  });

  it("counts the showcase after the safety margin", async () => {
    const { stockSent } = await onShopeeAndMock(5);
    expect(await stockSent({ safetyUnits: 4, showcaseUnits: 1000 })).toEqual({
      shopee: 1001,
      mock: 1,
    });
    expect(await stockSent({ safetyUnits: 5, showcaseUnits: 1000 })).toEqual({
      shopee: 0,
      mock: 0,
    });
  });

  it("sends 0 to a paused Shopee listing", async () => {
    const { shopeeExternalId, stockSent } = await onShopeeAndMock(50);
    await database
      .update(listingTargets)
      .set({ pauseRequested: true })
      .where(eq(listingTargets.externalId, shopeeExternalId));
    expect((await stockSent({ safetyUnits: 0, showcaseUnits: 1000 })).shopee).toBe(0);
  });

  it("keeps a huge shelf count within the stock column instead of failing the whole sync", async () => {
    const { product, stockSent } = await onShopeeAndMock(1);
    await database
      .update(supplierProducts)
      .set({ stock: 2_147_483_600 })
      .where(eq(supplierProducts.id, product.productId));
    expect(await stockSent({ safetyUnits: 0, showcaseUnits: 100_000 })).toEqual({
      shopee: 2_147_483_647,
      mock: 2_147_483_600,
    });
  });
});

const REVIEWABLE_SINCE = new Date("2026-01-01T00:00:00Z");

/** Shortage warnings in a reader's bell. */
async function shortagesInBell(tenantId: string, userId = `leitor-${tenantId}`) {
  const { events } = await listNotificationEvents(database, {
    tenantId,
    userId,
    reviewableSince: REVIEWABLE_SINCE,
  });
  return events.flatMap((event) => (event.kind === "stock_shortage" ? [event] : []));
}

async function shortageWarnings(tenantId: string): Promise<string[]> {
  return (await shortagesInBell(tenantId)).map((event) => event.entityId);
}

describe("shortages the reseller sees", () => {
  it("warns in the bell while a paid order is short, and only its own store", async () => {
    const product = await sharedProduct(0);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    const result = await sell(product.first, order);
    expect(await shortageWarnings(product.first.tenantId)).toContain(result.orderId);
    expect(await shortageWarnings(product.second.tenantId)).not.toContain(result.orderId);

    const shortages = await shortagesInBell(product.first.tenantId);
    expect(shortages.find((event) => event.entityId === result.orderId)).toMatchObject({
      kind: "stock_shortage",
      externalOrderId: order.externalOrderId,
      productTitle: product.sku,
    });
  });

  it("drops the warning once stock comes back and the order is held", async () => {
    const product = await sharedProduct(0);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    const result = await sell(product.first, order);
    await setShelf(product.productId, 2);
    await sell(product.first, order);
    expect(await shortageWarnings(product.first.tenantId)).not.toContain(result.orderId);
  });

  it("drops the warning when the short order is cancelled", async () => {
    const product = await sharedProduct(0);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    const result = await sell(product.first, order);
    await sell(product.first, { ...order, status: "cancelled" });
    expect(await shortageWarnings(product.first.tenantId)).not.toContain(result.orderId);
  });

  it("keeps an open shortage after the reseller clears the bell, dated when it began", async () => {
    const product = await sharedProduct(0);
    // Placed days ago; the shortage itself starts now, when the order is paid.
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    const before = new Date();
    const result = await sell(product.first, order);
    const readers = await createTestUsers(database, 1);
    cleanups.push(readers.cleanup);
    const [userId] = readers.ids;
    if (!userId) {
      throw new Error("leitor");
    }
    await clearNotifications(database, { tenantId: product.first.tenantId, userId });
    const shortages = await shortagesInBell(product.first.tenantId, userId);
    const shortage = shortages.find((event) => event.entityId === result.orderId);
    expect(shortage).toBeDefined();
    expect(shortage?.at.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
  });

  it("lists one entry per short order, however many of its items are short", async () => {
    const first = await sharedProduct(0);
    const second = await sharedProduct(0);
    const other = await alsoSoldBy(first.first, second, `TWO-${second.sku}`);
    const order = orderOf(first.first, first.sku, { status: "paid", quantity: 1 });
    const [ours] = order.items;
    if (!ours) {
      throw new Error("item");
    }
    const result = await sell(first.first, { ...order, items: [ours, other] });
    const warnings = await shortageWarnings(first.first.tenantId);
    expect(warnings.filter((orderId) => orderId === result.orderId)).toHaveLength(1);
  });

  it("marks the short order in the operations list", async () => {
    const product = await sharedProduct(1);
    const held = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    const short = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    await sell(product.first, held);
    await sell(product.first, short);
    const shortFlag = async (externalOrderId: string) => {
      const page = await listOperationalOrders(database, product.first.tenantId, {
        query: externalOrderId,
        stage: "all",
        page: 1,
      });
      return page.items.map((row) => row.stockShort);
    };
    expect(await shortFlag(held.externalOrderId)).toEqual([false]);
    expect(await shortFlag(short.externalOrderId)).toEqual([true]);
  });
});

describe("items the reservation leaves alone", () => {
  it("does not touch stock for an item that is not one of our listings", async () => {
    const product = await sharedProduct(5);
    const order = orderOf(product.first, product.sku, { status: "paid", quantity: 1 });
    const [ours] = order.items;
    if (!ours) {
      throw new Error("item");
    }
    const foreign = { ...order, items: [{ ...ours, externalListingId: "NOT-OURS" }] };
    await sell(product.first, foreign);
    expect(await shelfOf(product.productId)).toEqual({ stock: 5, reserved: 0 });
  });

  it("never touches items sold before reservations existed", async () => {
    const product = await sharedProduct(5);
    const order = orderOf(product.first, product.sku, { status: "pending", quantity: 1 });
    const result = await sell(product.first, order);
    await database
      .update(orderItems)
      .set({ stockState: "untracked" })
      .where(eq(orderItems.orderId, result.orderId));
    await sell(product.first, { ...order, status: "paid" });
    await sell(product.first, { ...order, status: "shipped" });
    await sell(product.first, { ...order, status: "cancelled" });
    expect(await shelfOf(product.productId)).toEqual({ stock: 5, reserved: 0 });
    const [row] = await database
      .select({ status: orders.status })
      .from(orders)
      .where(eq(orders.id, result.orderId));
    expect(row?.status).toBe("cancelled");
  });
});
