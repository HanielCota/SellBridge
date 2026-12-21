import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, notificationDeliveries, orderShipments, suppliers } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  createTestUsers,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { queueLateShipmentNotices } from "./notification-late-shipments.ts";
import { shipmentLateEvents } from "./shipment-timing.ts";
import { upsertMarketplaceOrder } from "./orders.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
const DAY = 86_400_000;
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let ownerA = "";
let ownerB = "";
let storeA = "";

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  users = await createTestUsers(database, 2);
  [ownerA = "", ownerB = ""] = users.ids;
  await database.insert(member).values(
    [
      [tenants.tenantA, ownerA],
      [tenants.tenantB, ownerB],
    ].map(([organizationId = "", userId = ""]) => ({
      id: randomUUID(),
      organizationId,
      userId,
      role: "owner",
      createdAt: new Date(),
    })),
  );
  storeA = (
    await upsertStoreConnection(database, testStoreInput(tenants.tenantA, `late-${randomUUID()}`))
  ).id;
  supplier = await createTestSupplierProduct(database, {
    sku: `LATE-${randomUUID()}`,
    title: "Fone",
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
  await supplier.cleanup();
  await database.$client.end();
});

async function lateParcel(dispatchDeadlineAt: Date) {
  const { orderId } = await upsertMarketplaceOrder(database, tenants.tenantA, storeA, {
    externalOrderId: `ORD-${randomUUID()}`,
    status: "paid",
    totalCents: 2500,
    marketplaceFeeCents: 0,
    buyerName: null,
    orderedAt: new Date(Date.now() - 10 * DAY),
    items: [],
  });
  const [shipment] = await database
    .insert(orderShipments)
    .values({
      tenantId: tenants.tenantA,
      orderId,
      supplierId: supplier.supplierId,
      address: testAddress,
      items: [],
      dispatchDeadlineAt,
    })
    .returning({ id: orderShipments.id });
  if (shipment === undefined) {
    throw new Error("envio não criado");
  }
  return shipment.id;
}

async function lateNotices(userId: string, shipmentId: string, channel: "email" | "push") {
  return database
    .select()
    .from(notificationDeliveries)
    .where(
      and(
        eq(notificationDeliveries.recipientId, userId),
        eq(notificationDeliveries.channel, channel),
        eq(notificationDeliveries.dedupeKey, `shipment:${shipmentId}:late:dispatch_overdue`),
      ),
    );
}

describe("queueLateShipmentNotices", () => {
  it("notifies the workspace once when a parcel just became late, never by e-mail", async () => {
    const shipmentId = await lateParcel(new Date(Date.now() - 2 * DAY));
    await queueLateShipmentNotices(database, { now: new Date(), tenantId: tenants.tenantA });
    await queueLateShipmentNotices(database, { now: new Date(), tenantId: tenants.tenantA });
    const pushes = await lateNotices(ownerA, shipmentId, "push");
    expect(pushes).toHaveLength(1);
    expect(await lateNotices(ownerA, shipmentId, "email")).toEqual([]);
    expect(pushes[0]?.content).toMatchObject({
      subject: expect.stringContaining("Despacho atrasado"),
    });
    expect(await lateNotices(ownerB, shipmentId, "push")).toEqual([]);
  });

  it("also tells the supplier's people that its parcel missed the posting time", async () => {
    await database
      .update(suppliers)
      .set({ organizationId: tenants.tenantB, catalogKind: "supplier" })
      .where(eq(suppliers.id, supplier.supplierId));
    const shipmentId = await lateParcel(new Date(Date.now() - 2 * DAY));

    await queueLateShipmentNotices(database, { now: new Date(), tenantId: tenants.tenantA });
    const supplierPushes = await lateNotices(ownerB, shipmentId, "push");
    await database
      .update(suppliers)
      .set({ organizationId: null })
      .where(eq(suppliers.id, supplier.supplierId));

    expect(supplierPushes).toHaveLength(1);
    expect(supplierPushes[0]?.content).toMatchObject({
      paragraphs: expect.arrayContaining([expect.stringContaining("passou do prazo para postar")]),
      actionPath: expect.stringContaining("/fornecedor/painel/pedidos?tab=problem"),
    });
  });

  it("leaves alone parcels that were already late long ago", async () => {
    const shipmentId = await lateParcel(new Date(Date.now() - 20 * DAY));
    await queueLateShipmentNotices(database, { now: new Date(), tenantId: tenants.tenantA });
    expect(await lateNotices(ownerA, shipmentId, "push")).toEqual([]);
  });

  it("ignores parcels on time", async () => {
    const shipmentId = await lateParcel(new Date(Date.now() + 2 * DAY));
    await queueLateShipmentNotices(database, { now: new Date(), tenantId: tenants.tenantA });
    expect(await lateNotices(ownerA, shipmentId, "push")).toEqual([]);
  });
});

describe("shipmentLateEvents", () => {
  it("puts a parcel past its posting time in the supplier's bell, leading to its orders", async () => {
    await database
      .update(suppliers)
      .set({ organizationId: tenants.tenantB, catalogKind: "supplier" })
      .where(eq(suppliers.id, supplier.supplierId));
    const shipmentId = await lateParcel(new Date(Date.now() - 60 * 60 * 1000));

    const events = await shipmentLateEvents(database, {
      tenantId: tenants.tenantB,
      limit: 50,
      now: new Date(),
    });
    await database
      .update(suppliers)
      .set({ organizationId: null })
      .where(eq(suppliers.id, supplier.supplierId));

    expect(events.find((event) => event.shipmentId === shipmentId)).toMatchObject({
      delay: "dispatch_overdue",
      reader: "supplier",
    });
  });
});
