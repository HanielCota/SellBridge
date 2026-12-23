import { randomUUID } from "node:crypto";
import {
  OUT_OF_STOCK_CANCEL_NOTE,
  SUPPLIER_OUT_OF_STOCK_NOTE,
} from "@sellbridge/shared/supplier-panel-orders-tabs";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  orderItems,
  orders,
  orderShipments,
  shipmentEvents,
  shipmentPayments,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { forwardOrder, updateShipment } from "./fulfillment.ts";
import { listNotificationEvents } from "./notifications.ts";
import {
  cancelOverdueOutOfStockParcels,
  OUT_OF_STOCK_CANCEL_BATCH_LIMIT,
} from "./out-of-stock-cancellation.ts";
import { upsertStoreConnection } from "./stores.ts";
import { acceptReleasedShipments } from "./supplier-auto-accept.ts";
import { cancelledBySupplier } from "./supplier-panel-home.ts";
import { listShipmentPaymentRefundCandidates } from "./supplier-payments.ts";

const HOUR = 3_600_000;
const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let storeId = "";

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  supplier = await createTestSupplierProduct(database, {
    sku: `OOS-${randomUUID().slice(0, 6)}`,
    title: "Camiseta",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  storeId = (await upsertStoreConnection(database, testStoreInput(tenants.tenantA, randomUUID())))
    .id;
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
  await database.$client.end();
});

/** A forwarded parcel, paid to the supplier `paidHoursAgo` ago, with its dispatch date. */
async function paidParcel(options: {
  paidHoursAgo: number;
  short?: boolean;
  accept?: boolean;
}): Promise<{ shipmentId: string; paymentId: string; orderId: string }> {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenants.tenantA,
      storeConnectionId: storeId,
      externalOrderId: `OOS-${randomUUID().slice(0, 8)}`,
      status: "paid",
      totalCents: 5000,
      orderedAt: new Date(Date.now() - options.paidHoursAgo * HOUR),
    })
    .returning();
  if (order === undefined) throw new Error("No order");
  await database.insert(orderItems).values({
    tenantId: tenants.tenantA,
    orderId: order.id,
    supplierProductId: supplier.productId,
    title: "Camiseta",
    quantity: 1,
    unitPriceCents: 5000,
    unitCostCents: 1000,
    ...(options.short === true ? { stockState: "short" as const } : {}),
  });
  const [link] = await forwardOrder(database, tenants.tenantA, {
    orderId: order.id,
    address: testAddress,
    notes: "",
  });
  if (link === undefined) throw new Error("No shipment");
  if (options.accept === true) {
    await acceptReleasedShipments(database, { orderId: order.id });
  }
  const paidAt = new Date(Date.now() - options.paidHoursAgo * HOUR);
  await database
    .update(orderShipments)
    // The marketplace's posting date: it passed a day after the payment.
    .set({ dispatchDeadlineAt: new Date(paidAt.getTime() + 24 * HOUR) })
    .where(eq(orderShipments.id, link.shipmentId));
  const [payment] = await database
    .insert(shipmentPayments)
    .values({
      shipmentId: link.shipmentId,
      supplierId: supplier.supplierId,
      provider: "asaas",
      status: "approved",
      amountCents: 1000,
      platformFeeCents: 40,
      platformFeeBasisPoints: 400,
      paidAt,
    })
    .returning({ id: shipmentPayments.id });
  if (payment === undefined) throw new Error("No payment");
  return { shipmentId: link.shipmentId, paymentId: payment.id, orderId: order.id };
}

/** Half of the connection pool, so the parcels never wait for one another's connection. */
const PARCELS_AT_ONCE = 5;

async function shortPaidParcels(amount: number, paidHoursAgo: number): Promise<string[]> {
  const shipmentIds: string[] = [];
  while (shipmentIds.length < amount) {
    const parcels = await Promise.all(
      Array.from({ length: Math.min(PARCELS_AT_ONCE, amount - shipmentIds.length) }, () =>
        paidParcel({ paidHoursAgo, short: true }),
      ),
    );
    shipmentIds.push(...parcels.map((parcel) => parcel.shipmentId));
  }
  return shipmentIds;
}

async function markOutOfStock(shipmentId: string): Promise<void> {
  await database.insert(shipmentEvents).values({
    shipmentId,
    status: "accepted",
    actor: "Fornecedor",
    note: SUPPLIER_OUT_OF_STOCK_NOTE,
  });
}

async function cancelAsReseller(shipmentId: string): Promise<void> {
  await updateShipment(
    database,
    {
      shipmentId,
      status: "cancelled",
      carrier: "",
      trackingCode: "",
      trackingUrl: "",
      note: "O comprador desistiu",
    },
    { tenantId: tenants.tenantA },
  );
}

async function refundCandidate(paymentId: string) {
  const candidates = await listShipmentPaymentRefundCandidates(database, {
    provider: "asaas",
    limit: 500,
  });
  return candidates.find((candidate) => candidate.payment.id === paymentId);
}

async function bellOf(tenantId: string) {
  const { events } = await listNotificationEvents(database, {
    tenantId,
    userId: `leitor-${tenantId}`,
    reviewableSince: new Date("2026-01-01T00:00:00Z"),
  });
  return events;
}

async function parcelFacts(shipmentId: string) {
  const [row] = await database
    .select({ status: orderShipments.status, countsForSupplier: cancelledBySupplier })
    .from(orderShipments)
    // With one table drizzle drops the column's table name, which the subquery then misreads.
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .where(eq(orderShipments.id, shipmentId));
  return row;
}

describe("a reseller cancelling a paid parcel", () => {
  it("gives the money back at once when the supplier had marked it out of stock", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 2, accept: true });
    await markOutOfStock(parcel.shipmentId);

    await cancelAsReseller(parcel.shipmentId);

    expect((await refundCandidate(parcel.paymentId))?.cancelledByResellerAfterAccept).toBe(false);
    expect((await parcelFacts(parcel.shipmentId))?.countsForSupplier).toBe(true);
  });

  it("still holds a refund for a stocked parcel with an old shortage date", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 2, accept: true });
    await database
      .update(orderItems)
      .set({ stockState: "reserved", shortSince: new Date(Date.now() - 4 * HOUR) })
      .where(eq(orderItems.orderId, parcel.orderId));

    await cancelAsReseller(parcel.shipmentId);

    expect((await refundCandidate(parcel.paymentId))?.cancelledByResellerAfterAccept).toBe(true);
    expect((await parcelFacts(parcel.shipmentId))?.countsForSupplier).toBe(false);
  });

  it("still leaves an accepted parcel in stock to the team, not the supplier's count", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 2, accept: true });

    await cancelAsReseller(parcel.shipmentId);

    expect((await refundCandidate(parcel.paymentId))?.cancelledByResellerAfterAccept).toBe(true);
    expect((await parcelFacts(parcel.shipmentId))?.countsForSupplier).toBe(false);
  });
});

describe("what the reseller sees in the bell", () => {
  it("warns about a parcel the supplier marked out of stock", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 2, accept: true });
    await markOutOfStock(parcel.shipmentId);

    const events = await bellOf(tenants.tenantA);

    expect(events).toContainEqual(
      expect.objectContaining({ kind: "stock_shortage", entityId: parcel.orderId }),
    );
  });

  it("tells the money came back once SellBridge cancelled the parcel at the deadline", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 120, accept: true });
    await markOutOfStock(parcel.shipmentId);

    await cancelOverdueOutOfStockParcels(database, new Date());

    const events = await bellOf(tenants.tenantA);
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "shipment_cancelled",
        shipmentId: parcel.shipmentId,
        reason: OUT_OF_STOCK_CANCEL_NOTE,
      }),
    );
    expect(events).not.toContainEqual(
      expect.objectContaining({ kind: "stock_shortage", entityId: parcel.orderId }),
    );
  });
});

describe("the bell after a short parcel is cancelled", () => {
  it("drops the shortage warning, so only the money-back notice is left", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 120, short: true });

    await cancelOverdueOutOfStockParcels(database, new Date());

    const events = await bellOf(tenants.tenantA);
    expect(events).toContainEqual(
      expect.objectContaining({ kind: "shipment_cancelled", shipmentId: parcel.shipmentId }),
    );
    expect(events).not.toContainEqual(
      expect.objectContaining({ kind: "stock_shortage", entityId: parcel.orderId }),
    );
  });
});

describe("cancelOverdueOutOfStockParcels", () => {
  it("cancels a paid parcel still marked out of stock once its deadline passed", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 120, accept: true });
    await markOutOfStock(parcel.shipmentId);

    const cancelled = await cancelOverdueOutOfStockParcels(database, new Date());

    expect(cancelled).toContain(parcel.shipmentId);
    expect(await parcelFacts(parcel.shipmentId)).toEqual({
      status: "cancelled",
      countsForSupplier: true,
    });
    const [cancelEvent] = await database
      .select({ actor: shipmentEvents.actor, note: shipmentEvents.note })
      .from(shipmentEvents)
      .where(
        and(
          eq(shipmentEvents.shipmentId, parcel.shipmentId),
          eq(shipmentEvents.status, "cancelled"),
        ),
      );
    expect(cancelEvent).toEqual({ actor: "SellBridge", note: OUT_OF_STOCK_CANCEL_NOTE });
    expect((await refundCandidate(parcel.paymentId))?.cancelledByResellerAfterAccept).toBe(false);
  });

  it("cancels a paid parcel whose item the stock never covered once its deadline passed", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 120, short: true });

    const cancelled = await cancelOverdueOutOfStockParcels(database, new Date());

    expect(cancelled).toContain(parcel.shipmentId);
    expect((await parcelFacts(parcel.shipmentId))?.status).toBe("cancelled");
  });

  it("waits while the out-of-stock parcel is still within its deadline", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 2, accept: true });
    await markOutOfStock(parcel.shipmentId);

    const cancelled = await cancelOverdueOutOfStockParcels(database, new Date());

    expect(cancelled).not.toContain(parcel.shipmentId);
    expect((await parcelFacts(parcel.shipmentId))?.status).toBe("accepted");
  });

  it("leaves a late parcel that is in stock to the usual late-dispatch rules", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 120, accept: true });

    const cancelled = await cancelOverdueOutOfStockParcels(database, new Date());

    expect(cancelled).not.toContain(parcel.shipmentId);
    expect((await parcelFacts(parcel.shipmentId))?.status).toBe("accepted");
  });

  it("cancels a short parcel if the late refund worker got there first", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 120, short: true });
    await database
      .update(shipmentPayments)
      .set({ status: "refunded", refundRequestedAt: new Date(), refundReason: "not_dispatched" })
      .where(eq(shipmentPayments.id, parcel.paymentId));

    const cancelled = await cancelOverdueOutOfStockParcels(database, new Date());

    expect(cancelled).toContain(parcel.shipmentId);
    expect((await parcelFacts(parcel.shipmentId))?.status).toBe("cancelled");
  });

  it("does not let older payments with future deadlines fill the cancellation batch", async () => {
    const waiting = await shortPaidParcels(OUT_OF_STOCK_CANCEL_BATCH_LIMIT, 500);
    await database
      .update(orderShipments)
      .set({ dispatchDeadlineAt: new Date(Date.now() + 240 * HOUR) })
      .where(inArray(orderShipments.id, waiting));
    const due = await paidParcel({ paidHoursAgo: 120, short: true });

    const cancelled = await cancelOverdueOutOfStockParcels(database, new Date());

    expect(cancelled).toContain(due.shipmentId);
  });

  it("leaves a parcel whose item arrived after the mark", async () => {
    const parcel = await paidParcel({ paidHoursAgo: 120, accept: true });
    await markOutOfStock(parcel.shipmentId);
    await database.insert(shipmentEvents).values({
      shipmentId: parcel.shipmentId,
      status: "accepted",
      actor: "Fornecedor",
      note: "O item chegou: o fornecedor tem o item para enviar.",
    });

    const cancelled = await cancelOverdueOutOfStockParcels(database, new Date());

    expect(cancelled).not.toContain(parcel.shipmentId);
  });
});
