import { randomUUID } from "node:crypto";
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
import { forwardOrder } from "./fulfillment.ts";
import { upsertStoreConnection } from "./stores.ts";
import { LABEL_PRINTED_READY_NOTE, recordLabelsPrinted } from "./shipment-labels.ts";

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
      externalOrderId: `LABEL-${randomUUID().slice(0, 8)}`,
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
    sku: `LABEL-${randomUUID().slice(0, 6)}`,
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

async function printLabel(orderId: string) {
  await recordLabelsPrinted(database, [{ orderId, marketplaceShipmentId: "4400" }]);
}

async function setStatus(shipmentId: string, status: "accepted" | "picking") {
  await database.update(orderShipments).set({ status }).where(eq(orderShipments.id, shipmentId));
}

describe("recordLabelsPrinted", () => {
  it("moves an accepted parcel to ready once its label prints, saying why in the history", async () => {
    const parcel = await forwardedParcel();
    await setStatus(parcel.shipmentId, "accepted");

    await printLabel(parcel.orderId);

    expect(await statusOf(parcel.shipmentId)).toBe("ready");
    const events = await database
      .select({ status: shipmentEvents.status, note: shipmentEvents.note })
      .from(shipmentEvents)
      .where(eq(shipmentEvents.shipmentId, parcel.shipmentId))
      .orderBy(asc(shipmentEvents.createdAt));
    expect(events.at(-1)).toEqual({ status: "ready", note: LABEL_PRINTED_READY_NOTE });
  });

  it("moves a parcel on the separating step to ready too", async () => {
    const parcel = await forwardedParcel();
    await setStatus(parcel.shipmentId, "picking");

    await printLabel(parcel.orderId);

    expect(await statusOf(parcel.shipmentId)).toBe("ready");
  });

  it("does not move a parcel already ready again when the label prints twice", async () => {
    const parcel = await forwardedParcel();
    await setStatus(parcel.shipmentId, "accepted");
    await printLabel(parcel.orderId);

    await printLabel(parcel.orderId);

    const readyEvents = await database
      .select({ status: shipmentEvents.status })
      .from(shipmentEvents)
      .where(eq(shipmentEvents.shipmentId, parcel.shipmentId));
    expect(readyEvents.filter((event) => event.status === "ready")).toHaveLength(1);
  });

  it("keeps a parcel not accepted yet where it is", async () => {
    const parcel = await forwardedParcel();

    await printLabel(parcel.orderId);

    expect(await statusOf(parcel.shipmentId)).toBe("forwarded");
  });

  it("keeps a held parcel where it is", async () => {
    const parcel = await forwardedParcel();
    await setStatus(parcel.shipmentId, "accepted");
    const rule = { requireReceivingAccountSince: new Date(Date.now() - HOUR * 24) };
    await database
      .insert(platformSettings)
      .values({ id: 1, ...rule })
      .onConflictDoUpdate({ target: platformSettings.id, set: rule });

    await printLabel(parcel.orderId);

    expect(await statusOf(parcel.shipmentId)).toBe("accepted");
  });
});
