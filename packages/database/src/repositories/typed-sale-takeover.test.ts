import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  member,
  notificationDeliveries,
  orderItems,
  orders,
  orderShipments,
  shipmentEvents,
  supplierProducts,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  createTestUsers,
  testStoreInput,
} from "../testing/fixtures.ts";
import { createListingWithTargets, markTargetPublished } from "./listings.ts";
import { type IncomingOrder, recordManualOrder, upsertMarketplaceOrder } from "./orders.ts";
import { ensureManualStore, upsertStoreConnection } from "./stores.ts";

const BAG_AD = "EXT-BAG";
const SHOE_AD = "EXT-SHOE";

type TestProduct = Awaited<ReturnType<typeof createTestSupplierProduct>>;

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let bag: TestProduct;
let shoe: TestProduct;
let tenantId = "";
let storeId = "";
let manualStoreId = "";

async function publish(product: TestProduct, externalId: string): Promise<void> {
  const listing = await createListingWithTargets(
    database,
    tenantId,
    { supplierProductId: product.productId, title: externalId, description: "", priceCents: 2990 },
    [storeId],
  );
  const [targetId] = listing.targetIds;
  if (targetId === undefined) {
    throw new Error("listing target not created");
  }
  await markTargetPublished(database, targetId, { externalId, externalUrl: null });
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  tenantId = tenants.tenantA;
  users = await createTestUsers(database, 1);
  const [userId] = users.ids;
  if (userId === undefined) {
    throw new Error("user not created");
  }
  await database.insert(member).values({
    id: randomUUID(),
    organizationId: tenantId,
    userId,
    role: "owner",
    createdAt: new Date(),
  });
  bag = await createTestSupplierProduct(database, {
    sku: "TAKEOVER-BAG",
    title: "Bolsa",
    costCents: 1790,
    suggestedPriceCents: 2990,
    stock: 100,
  });
  shoe = await createTestSupplierProduct(database, {
    sku: "TAKEOVER-SHOE",
    title: "Tênis",
    costCents: 5000,
    suggestedPriceCents: 9990,
    stock: 100,
  });
  const store = await upsertStoreConnection(database, {
    ...testStoreInput(tenantId, `takeover-${randomUUID()}`),
    marketplace: "shopee",
  });
  storeId = store.id;
  manualStoreId = await ensureManualStore(database, tenantId, "shopee");
  await publish(bag, BAG_AD);
  await publish(shoe, SHOE_AD);
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
  await bag.cleanup();
  await shoe.cleanup();
  await database.$client.end();
});

function saleNumber(): string {
  return `261224${randomUUID().slice(0, 8).toUpperCase()}`;
}

async function typeSale(number: string): Promise<string> {
  const result = await recordManualOrder(database, tenantId, manualStoreId, {
    externalOrderId: number,
    buyerName: "Maria",
    orderedAt: new Date("2026-12-24T12:00:00Z"),
    marketplaceFeeCents: 500,
    items: [
      {
        supplierProductId: bag.productId,
        title: "Bolsa",
        quantity: 1,
        unitPriceCents: 2990,
        costCents: 1790,
      },
    ],
  });
  return result.orderId;
}

function storeSale(number: string, changes: Partial<IncomingOrder> = {}): IncomingOrder {
  return {
    externalOrderId: number,
    status: "paid",
    totalCents: 3490,
    marketplaceFeeCents: 700,
    buyerName: "Maria",
    orderedAt: new Date("2026-12-24T11:30:00Z"),
    items: [{ externalListingId: BAG_AD, title: "Bolsa", quantity: 1, unitPriceCents: 3490 }],
    ...changes,
  };
}

async function syncSale(sale: IncomingOrder) {
  return upsertMarketplaceOrder(database, tenantId, storeId, sale);
}

async function forward(orderId: string): Promise<string> {
  const [item] = await database.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  if (item === undefined) {
    throw new Error("order item missing");
  }
  const [parcel] = await database
    .insert(orderShipments)
    .values({
      tenantId,
      orderId,
      supplierId: bag.supplierId,
      status: "accepted",
      address: {
        recipient: "Maria",
        postalCode: "01310100",
        street: "Avenida Paulista",
        number: "1000",
        complement: "",
        neighborhood: "Bela Vista",
        city: "São Paulo",
        state: "SP",
      },
      items: [{ orderItemId: item.id, title: item.title, sku: "BAG", quantity: item.quantity }],
    })
    .returning({ id: orderShipments.id });
  if (parcel === undefined) {
    throw new Error("parcel not created");
  }
  return parcel.id;
}

async function ordersOfSale(number: string) {
  return database
    .select({
      id: orders.id,
      storeId: orders.storeConnectionId,
      status: orders.status,
      totalCents: orders.totalCents,
      feeCents: orders.marketplaceFeeCents,
    })
    .from(orders)
    .where(and(eq(orders.tenantId, tenantId), eq(orders.externalOrderId, number)));
}

async function itemsOf(orderId: string) {
  return database
    .select({
      productId: orderItems.supplierProductId,
      quantity: orderItems.quantity,
      unitPriceCents: orderItems.unitPriceCents,
      externalListingId: orderItems.externalListingId,
      stockState: orderItems.stockState,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));
}

async function reserved(product: TestProduct): Promise<number> {
  const [row] = await database
    .select({ units: supplierProducts.reservedStock })
    .from(supplierProducts)
    .where(eq(supplierProducts.id, product.productId));
  return row?.units ?? 0;
}

async function historyOf(parcelId: string): Promise<string[]> {
  const events = await database
    .select({ note: shipmentEvents.note })
    .from(shipmentEvents)
    .where(eq(shipmentEvents.shipmentId, parcelId));
  return events.map((event) => event.note);
}

describe("the store's sale arriving after the same sale was typed by hand", () => {
  // Regression (23/12/2026): the late sale became a second order with a second stock hold.
  it("takes over the typed order instead of creating another", async () => {
    const number = saleNumber();
    const typedId = await typeSale(number);
    const before = await reserved(bag);

    const result = await syncSale(storeSale(number));

    expect(result).toMatchObject({ status: "updated", orderId: typedId });
    expect(await ordersOfSale(number)).toEqual([
      { id: typedId, storeId, status: "paid", totalCents: 3490, feeCents: 700 },
    ]);
    expect(await itemsOf(typedId)).toEqual([
      {
        productId: bag.productId,
        quantity: 1,
        unitPriceCents: 3490,
        externalListingId: BAG_AD,
        stockState: "reserved",
      },
    ]);
    expect(await reserved(bag)).toBe(before);
  });

  it("takes over a number typed in small letters with a #", async () => {
    const number = saleNumber();
    const typedId = await typeSale(`#${number.toLowerCase()}`);

    const result = await syncSale(storeSale(number));

    expect(result.orderId).toBe(typedId);
    expect(await ordersOfSale(number)).toHaveLength(1);
  });

  it("keeps the parcel already sent to the supplier", async () => {
    const number = saleNumber();
    const typedId = await typeSale(number);
    const parcelId = await forward(typedId);

    await syncSale(storeSale(number));

    const parcels = await database
      .select({ id: orderShipments.id, status: orderShipments.status })
      .from(orderShipments)
      .where(eq(orderShipments.orderId, typedId));
    expect(parcels).toEqual([{ id: parcelId, status: "accepted" }]);
    expect(await ordersOfSale(number)).toHaveLength(1);
    expect(await historyOf(parcelId)).toEqual([]);
  });

  it("moves the parcel along when the store brings the sale already sent", async () => {
    const number = saleNumber();
    const parcelId = await forward(await typeSale(number));

    await syncSale(storeSale(number, { status: "shipped" }));

    const [parcel] = await database
      .select({ status: orderShipments.status })
      .from(orderShipments)
      .where(eq(orderShipments.id, parcelId));
    expect(parcel?.status).toBe("shipped");
  });

  it("cancels the parcel and gives the stock back when the store later cancels the sale", async () => {
    const number = saleNumber();
    const before = await reserved(bag);
    const typedId = await typeSale(number);
    const parcelId = await forward(typedId);
    await syncSale(storeSale(number));

    await syncSale(storeSale(number, { status: "cancelled" }));

    const [parcel] = await database
      .select({ status: orderShipments.status })
      .from(orderShipments)
      .where(eq(orderShipments.id, parcelId));
    expect(parcel?.status).toBe("cancelled");
    expect(await reserved(bag)).toBe(before);
  });

  it("leaves a typed sale of another reseller alone", async () => {
    const number = saleNumber();
    const otherStoreId = await ensureManualStore(database, tenants.tenantB, "shopee");
    const typed = await recordManualOrder(database, tenants.tenantB, otherStoreId, {
      externalOrderId: number,
      buyerName: "Ana",
      orderedAt: new Date("2026-12-24T12:00:00Z"),
      marketplaceFeeCents: 0,
      items: [
        {
          supplierProductId: bag.productId,
          title: "Bolsa",
          quantity: 1,
          unitPriceCents: 2990,
          costCents: 1790,
        },
      ],
    });

    const result = await syncSale(storeSale(number));

    expect(result.status).toBe("created");
    expect(result.orderId).not.toBe(typed.orderId);
  });
});

describe("the store's sale with other products than the typed one", () => {
  const shoes = [{ externalListingId: SHOE_AD, title: "Tênis", quantity: 2, unitPriceCents: 9990 }];

  it("replaces the typed products while nothing went to the supplier", async () => {
    const number = saleNumber();
    const bagsBefore = await reserved(bag);
    const shoesBefore = await reserved(shoe);
    const typedId = await typeSale(number);

    await syncSale(storeSale(number, { items: shoes }));

    expect(await itemsOf(typedId)).toMatchObject([
      { productId: shoe.productId, quantity: 2, stockState: "reserved" },
    ]);
    expect(await reserved(bag)).toBe(bagsBefore);
    expect(await reserved(shoe)).toBe(shoesBefore + 2);
  });

  it("keeps what was sent to the supplier and tells both sides to check", async () => {
    const number = saleNumber();
    const typedId = await typeSale(number);
    const parcelId = await forward(typedId);

    await syncSale(storeSale(number, { items: shoes }));

    expect(await itemsOf(typedId)).toMatchObject([{ productId: bag.productId, quantity: 1 }]);
    expect(await historyOf(parcelId)).toEqual([
      expect.stringMatching(/a Shopee informou 2 × Tênis.*1 × Bolsa.*Confira antes de enviar/),
    ]);
    const notices = await database
      .select({ id: notificationDeliveries.id })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.dedupeKey, `order:${typedId}:typed_sale_differs`));
    expect(notices.length).toBeGreaterThan(0);
  });

  it("keeps the typed product when the store's ad is not tied to the catalog", async () => {
    const number = saleNumber();
    const typedId = await typeSale(number);

    await syncSale(
      storeSale(number, {
        items: [
          { externalListingId: "EXT-UNKNOWN", title: "Bolsa", quantity: 1, unitPriceCents: 3490 },
        ],
      }),
    );

    expect(await itemsOf(typedId)).toMatchObject([
      { productId: bag.productId, externalListingId: "EXT-UNKNOWN", unitPriceCents: 3490 },
    ]);
  });
});
