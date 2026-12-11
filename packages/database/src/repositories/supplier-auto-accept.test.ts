import { randomUUID } from "node:crypto";
import { SUPPLIER_OUT_OF_STOCK_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { asc, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  orderItems,
  orders,
  orderShipments,
  platformSettings,
  shipmentEvents,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { forwardOrder, updateShipment } from "./fulfillment.ts";
import { upsertStoreConnection } from "./stores.ts";
import { acceptReleasedShipments, AUTO_ACCEPT_NOTE } from "./supplier-auto-accept.ts";
import { listSupplierShipments } from "./supplier-panel-orders.ts";

const HOUR = 3_600_000;
const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let storeId = "";

async function forwardedParcel(options: { stockState?: "short" } = {}) {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenants.tenantA,
      storeConnectionId: storeId,
      externalOrderId: `AUTO-${randomUUID().slice(0, 8)}`,
      status: "paid",
      totalCents: 5000,
      orderedAt: new Date(),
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
    ...(options.stockState === undefined ? {} : { stockState: options.stockState }),
  });
  const [link] = await forwardOrder(database, tenants.tenantA, {
    orderId: order.id,
    address: testAddress,
    notes: "",
  });
  if (link === undefined) throw new Error("No shipment");
  return { shipmentId: link.shipmentId, orderId: order.id };
}

async function statusOf(shipmentId: string) {
  const [row] = await database
    .select({ status: orderShipments.status })
    .from(orderShipments)
    .where(eq(orderShipments.id, shipmentId));
  return row?.status;
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  supplier = await createTestSupplierProduct(database, {
    sku: `AUTO-${randomUUID().slice(0, 6)}`,
    title: "Camiseta",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  storeId = (await upsertStoreConnection(database, testStoreInput(tenants.tenantA, randomUUID())))
    .id;
});

afterEach(async () => {
  await database
    .update(platformSettings)
    .set({ requireReceivingAccountSince: null, paymentBeforePreparingSince: null })
    .where(eq(platformSettings.id, 1));
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
  await database.$client.end();
});

describe("acceptReleasedShipments", () => {
  it("accepts a paid, released parcel of the order right after its forward", async () => {
    const parcel = await forwardedParcel();

    const accepted = await acceptReleasedShipments(database, { orderId: parcel.orderId });

    expect(accepted).toEqual([parcel.shipmentId]);
    expect(await statusOf(parcel.shipmentId)).toBe("accepted");
    const events = await database
      .select({
        status: shipmentEvents.status,
        actor: shipmentEvents.actor,
        note: shipmentEvents.note,
      })
      .from(shipmentEvents)
      .where(eq(shipmentEvents.shipmentId, parcel.shipmentId))
      .orderBy(asc(shipmentEvents.createdAt));
    expect(events.at(-1)).toEqual({
      status: "accepted",
      actor: "SellBridge",
      note: AUTO_ACCEPT_NOTE,
    });
  });

  it("accepts in the sweep a parcel released after its forward", async () => {
    const parcel = await forwardedParcel();

    const accepted = await acceptReleasedShipments(database, { limit: 500 });

    expect(accepted).toContain(parcel.shipmentId);
    expect(await statusOf(parcel.shipmentId)).toBe("accepted");
  });

  it("does not accept the same parcel twice", async () => {
    const parcel = await forwardedParcel();
    await acceptReleasedShipments(database, { orderId: parcel.orderId });

    const again = await acceptReleasedShipments(database, { orderId: parcel.orderId });

    expect(again).toEqual([]);
  });

  it("skips a parcel held for the supplier's receiving account", async () => {
    const rule = { requireReceivingAccountSince: new Date(Date.now() - HOUR) };
    await database
      .insert(platformSettings)
      .values({ id: 1, ...rule })
      .onConflictDoUpdate({ target: platformSettings.id, set: rule });
    const parcel = await forwardedParcel();

    const accepted = await acceptReleasedShipments(database, { orderId: parcel.orderId });

    expect(accepted).toEqual([]);
    expect(await statusOf(parcel.shipmentId)).toBe("forwarded");
  });

  it("skips a parcel whose sale is not released", async () => {
    const parcel = await forwardedParcel();
    await database.update(orders).set({ status: "cancelled" }).where(eq(orders.id, parcel.orderId));

    const accepted = await acceptReleasedShipments(database, { orderId: parcel.orderId });

    expect(accepted).toEqual([]);
    expect(await statusOf(parcel.shipmentId)).toBe("forwarded");
  });

  it("skips a parcel with an item short in stock", async () => {
    const parcel = await forwardedParcel({ stockState: "short" });

    const accepted = await acceptReleasedShipments(database, { orderId: parcel.orderId });

    expect(accepted).toEqual([]);
    expect(await statusOf(parcel.shipmentId)).toBe("forwarded");
  });

  it("skips a parcel the supplier marked out of stock, until a later note clears the mark", async () => {
    const parcel = await forwardedParcel();
    await database.insert(shipmentEvents).values({
      shipmentId: parcel.shipmentId,
      status: "forwarded",
      actor: "Fornecedor",
      note: SUPPLIER_OUT_OF_STOCK_NOTE,
      createdAt: new Date(Date.now() + 1000),
    });

    const whileMarked = await acceptReleasedShipments(database, { orderId: parcel.orderId });
    await database.insert(shipmentEvents).values({
      shipmentId: parcel.shipmentId,
      status: "forwarded",
      actor: "Fornecedor",
      note: "O item chegou.",
      createdAt: new Date(Date.now() + 2000),
    });
    const afterRestock = await acceptReleasedShipments(database, { orderId: parcel.orderId });

    expect(whileMarked).toEqual([]);
    expect(afterRestock).toEqual([parcel.shipmentId]);
  });
});

describe("supplier Pronto", () => {
  it("moves an accepted parcel straight to ready, without the separating step", async () => {
    const parcel = await forwardedParcel();
    await acceptReleasedShipments(database, { orderId: parcel.orderId });

    await updateShipment(
      database,
      {
        shipmentId: parcel.shipmentId,
        status: "ready",
        carrier: "",
        trackingCode: "",
        trackingUrl: "",
        note: "",
      },
      { supplierId: supplier.supplierId },
    );

    expect(await statusOf(parcel.shipmentId)).toBe("ready");
  });
});

async function problemRow(shipmentId: string) {
  const page = await listSupplierShipments(database, {
    supplierId: supplier.supplierId,
    tab: "problem",
    query: "",
    page: 1,
  });
  return page.items.find((item) => item.id === shipmentId);
}

describe("Sem estoque in the supplier list", () => {
  it("lists a parcel the supplier marked out of stock as a problem, with its own mark", async () => {
    const parcel = await forwardedParcel();
    await database.insert(shipmentEvents).values({
      shipmentId: parcel.shipmentId,
      status: "forwarded",
      actor: "Fornecedor",
      note: SUPPLIER_OUT_OF_STOCK_NOTE,
      createdAt: new Date(Date.now() + 1000),
    });

    const row = await problemRow(parcel.shipmentId);

    expect(row?.problems).toContain("out_of_stock");
    expect(row?.markedOutOfStock).toBe(true);
  });

  it("lists a parcel with an item short in stock as a problem the supplier mark does not clear", async () => {
    const parcel = await forwardedParcel({ stockState: "short" });

    const row = await problemRow(parcel.shipmentId);

    expect(row?.problems).toContain("out_of_stock");
    expect(row?.markedOutOfStock).toBe(false);
  });
});
