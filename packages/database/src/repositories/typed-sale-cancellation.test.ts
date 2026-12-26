import { randomUUID } from "node:crypto";
import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { SHIPMENT_ACTORS } from "@sellbridge/shared/schemas";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  member,
  notificationDeliveries,
  orders,
  orderShipments,
  orderStatusChanges,
  shipmentEvents,
  shipmentPayments,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  createTestUsers,
  testAddress,
  testStoreInput,
  testLabelUpload,
} from "../testing/fixtures.ts";
import { forwardOrder } from "./fulfillment.ts";
import { recordManualOrder, upsertMarketplaceOrder } from "./orders.ts";
import { ensureManualStore, upsertStoreConnection } from "./stores.ts";
import { acceptReleasedShipments } from "./supplier-auto-accept.ts";
import { listShipmentPaymentRefundCandidates } from "./supplier-payments.ts";
import { canCancelTypedSale, cancelTypedSale } from "./typed-sale-cancellation.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let bag: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let tenantId = "";
let storeId = "";
let manualStoreId = "";

/** Tenant A is the reseller; tenant B is the supplier's own organization. */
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
    organizationId: tenants.tenantB,
    userId,
    role: "owner",
    createdAt: new Date(),
  });
  bag = await createTestSupplierProduct(database, {
    sku: "CANCEL-TYPED-BAG",
    title: "Bolsa",
    costCents: 1790,
    suggestedPriceCents: 2990,
    stock: 100,
  });
  await database
    .update(suppliers)
    .set({ organizationId: tenants.tenantB })
    .where(eq(suppliers.id, bag.supplierId));
  const store = await upsertStoreConnection(database, {
    ...testStoreInput(tenantId, `cancel-typed-${randomUUID()}`),
    marketplace: "shopee",
  });
  storeId = store.id;
  manualStoreId = await ensureManualStore(database, tenantId, "shopee");
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
  await bag.cleanup();
  await database.$client.end();
});

function saleNumber(): string {
  return `261225${randomUUID().slice(0, 8).toUpperCase()}`;
}

async function typeSale(number = saleNumber()): Promise<string> {
  const result = await recordManualOrder(database, tenantId, manualStoreId, {
    externalOrderId: number,
    buyerName: "Maria",
    orderedAt: new Date("2026-12-25T12:00:00Z"),
    marketplaceFeeCents: 500,
    items: [
      {
        supplierProductId: bag.productId,
        title: "Bolsa",
        quantity: 2,
        unitPriceCents: 2990,
        costCents: 1790,
      },
    ],
  });
  return result.orderId;
}

async function addParcel(orderId: string, status: FulfillmentStatus): Promise<string> {
  const [parcel] = await database
    .insert(orderShipments)
    .values({
      tenantId,
      orderId,
      supplierId: bag.supplierId,
      status,
      address: testAddress,
      items: [],
    })
    .returning({ id: orderShipments.id });
  if (parcel === undefined) {
    throw new Error("parcel not created");
  }
  return parcel.id;
}

/** A parcel forwarded and paid to the supplier, by the same steps the screens take. */
async function payParcel(orderId: string): Promise<string> {
  const [link] = await forwardOrder(database, tenantId, {
    label: testLabelUpload(),
    orderId,
    address: testAddress,
    notes: "",
  });
  if (link === undefined) {
    throw new Error("parcel not forwarded");
  }
  const [payment] = await database
    .insert(shipmentPayments)
    .values({
      shipmentId: link.shipmentId,
      supplierId: bag.supplierId,
      provider: "asaas",
      status: "approved",
      amountCents: 3580,
      platformFeeCents: 40,
      platformFeeBasisPoints: 400,
      paidAt: new Date(),
    })
    .returning({ id: shipmentPayments.id });
  if (payment === undefined) {
    throw new Error("payment not created");
  }
  return payment.id;
}

async function refundCandidate(paymentId: string) {
  const candidates = await listShipmentPaymentRefundCandidates(database, {
    provider: "asaas",
    limit: 500,
  });
  return candidates.find((candidate) => candidate.payment.id === paymentId);
}

async function storedOrder(orderId: string) {
  const [order] = await database
    .select({
      number: orders.externalOrderId,
      status: orders.status,
      reversedAt: orders.reversedAt,
      freeSaleSlot: orders.freeSaleSlot,
    })
    .from(orders)
    .where(eq(orders.id, orderId));
  return order;
}

async function reserved(): Promise<number> {
  const [row] = await database
    .select({ units: supplierProducts.reservedStock })
    .from(supplierProducts)
    .where(eq(supplierProducts.id, bag.productId));
  return row?.units ?? 0;
}

describe("cancelling a sale typed by hand", () => {
  it("cancels the order and gives the stock and the free sale back", async () => {
    const before = await reserved();
    const orderId = await typeSale();
    await database.update(orders).set({ freeSaleSlot: 1 }).where(eq(orders.id, orderId));

    const stockMoves = await cancelTypedSale(database, tenantId, orderId);

    expect(stockMoves).toBeGreaterThan(0);
    expect(await storedOrder(orderId)).toMatchObject({
      status: "cancelled",
      reversedAt: expect.any(Date),
      freeSaleSlot: null,
    });
    expect(await reserved()).toBe(before);
    const changes = await database
      .select({ status: orderStatusChanges.status })
      .from(orderStatusChanges)
      .where(
        and(eq(orderStatusChanges.orderId, orderId), eq(orderStatusChanges.status, "cancelled")),
      );
    expect(changes).toHaveLength(1);
  });

  it("cancels the parcel as the reseller and tells the supplier not to ship", async () => {
    const orderId = await typeSale();
    const parcelId = await addParcel(orderId, "accepted");

    await cancelTypedSale(database, tenantId, orderId);

    const events = await database
      .select({
        status: shipmentEvents.status,
        actor: shipmentEvents.actor,
        note: shipmentEvents.note,
      })
      .from(shipmentEvents)
      .where(eq(shipmentEvents.shipmentId, parcelId));
    expect(events).toEqual([
      {
        status: "cancelled",
        actor: SHIPMENT_ACTORS.reseller,
        note: "Venda cancelada pelo revendedor. Não envie o produto; se já separou, devolva ao estoque.",
      },
    ]);
    const notices = await database
      .select({ id: notificationDeliveries.id })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.dedupeKey, `shipment:${parcelId}:sale_cancelled`));
    expect(notices.length).toBeGreaterThan(0);
  });

  it("changes nothing when cancelled again", async () => {
    const orderId = await typeSale();
    await cancelTypedSale(database, tenantId, orderId);
    const before = await reserved();

    const stockMoves = await cancelTypedSale(database, tenantId, orderId);

    expect(stockMoves).toBe(0);
    expect(await reserved()).toBe(before);
  });

  it("refuses once a parcel left", async () => {
    const orderId = await typeSale();
    await addParcel(orderId, "shipped");

    await expect(cancelTypedSale(database, tenantId, orderId)).rejects.toMatchObject({
      code: "CONFLICT",
      userMessage: expect.stringContaining("já saiu"),
    });

    expect((await storedOrder(orderId))?.status).toBe("paid");
  });

  it("refuses a sale brought by a connected store", async () => {
    const sale = await upsertMarketplaceOrder(database, tenantId, storeId, {
      externalOrderId: saleNumber(),
      status: "paid",
      totalCents: 2990,
      buyerName: "Maria",
      orderedAt: new Date("2026-12-25T12:00:00Z"),
      items: [{ externalListingId: "ad", title: "Bolsa", quantity: 1, unitPriceCents: 2990 }],
    });

    await expect(cancelTypedSale(database, tenantId, sale.orderId)).rejects.toMatchObject({
      code: "CONFLICT",
      userMessage: expect.stringContaining("veio da sua loja"),
    });
  });

  it("does not find the sale of another reseller", async () => {
    const orderId = await typeSale();

    await expect(cancelTypedSale(database, tenants.tenantB, orderId)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    expect((await storedOrder(orderId))?.status).toBe("paid");
  });
});

describe("the money of a paid parcel in a cancelled typed sale", () => {
  it("waits for the team when the supplier had accepted it", async () => {
    const orderId = await typeSale();
    const paymentId = await payParcel(orderId);
    await acceptReleasedShipments(database, { orderId });

    await cancelTypedSale(database, tenantId, orderId);

    expect(await refundCandidate(paymentId)).toMatchObject({
      cancelledByResellerAfterAccept: true,
    });
  });

  it("goes back on its own when the supplier had not accepted it", async () => {
    const orderId = await typeSale();
    const paymentId = await payParcel(orderId);

    await cancelTypedSale(database, tenantId, orderId);

    expect(await refundCandidate(paymentId)).toMatchObject({
      cancelledByResellerAfterAccept: false,
    });
  });
});

describe("the number of a cancelled typed sale", () => {
  it("can be typed again, more than once", async () => {
    const number = saleNumber();
    const first = await typeSale(number);
    await cancelTypedSale(database, tenantId, first);
    const second = await typeSale(number);
    await cancelTypedSale(database, tenantId, second);

    const third = await typeSale(number);

    expect(await storedOrder(first)).toMatchObject({ number: `${number} (cancelada)` });
    expect(await storedOrder(second)).toMatchObject({ number: `${number} (cancelada 2)` });
    expect(await storedOrder(third)).toMatchObject({ number, status: "paid" });
  });

  it("stays free for the sale the store brings later", async () => {
    const number = saleNumber();
    const typedId = await typeSale(number);
    await cancelTypedSale(database, tenantId, typedId);

    const sale = await upsertMarketplaceOrder(database, tenantId, storeId, {
      externalOrderId: number,
      status: "paid",
      totalCents: 2990,
      buyerName: "Maria",
      orderedAt: new Date("2026-12-25T12:00:00Z"),
      items: [{ externalListingId: "ad", title: "Bolsa", quantity: 1, unitPriceCents: 2990 }],
    });

    expect(sale.status).toBe("created");
    expect((await storedOrder(typedId))?.status).toBe("cancelled");
  });
});

describe("offering to cancel a sale", () => {
  it("is for a typed sale whose parcel has not left", async () => {
    const waiting = await typeSale();
    await addParcel(waiting, "picking");
    const gone = await typeSale();
    await addParcel(gone, "shipped");
    const cancelled = await typeSale();
    await cancelTypedSale(database, tenantId, cancelled);

    const offered = await Promise.all(
      [waiting, gone, cancelled].map((id) => canCancelTypedSale(database, tenantId, id)),
    );

    expect(offered).toEqual([true, false, false]);
    expect(await canCancelTypedSale(database, tenants.tenantB, waiting)).toBe(false);
  });
});
