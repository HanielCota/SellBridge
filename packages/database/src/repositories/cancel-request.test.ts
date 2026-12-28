import { randomUUID } from "node:crypto";
import { HOLD_REFUSALS } from "@sellbridge/shared/receiving-rules";
import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  member,
  notificationDeliveries,
  orders,
  orderShipments,
  suppliers,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  createTestUsers,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { endCancelRequests, startCancelRequests } from "./cancel-request.ts";
import { updateShipment } from "./fulfillment.ts";
import { clearNotifications, listNotificationEvents } from "./notifications.ts";
import { upsertMarketplaceOrder } from "./orders.ts";
import { countParcelAlerts } from "./staff-shipments.ts";
import { upsertStoreConnection } from "./stores.ts";
import { getSupplierPanelShipment } from "./supplier-panel-orders-detail.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let storeId = "";
let resellerOwner = "";
let supplierOwner = "";

/** Tenant A is the reseller; tenant B is the supplier's own organization (its panel account). */
beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  users = await createTestUsers(database, 2);
  [resellerOwner = "", supplierOwner = ""] = users.ids;
  const owner = { role: "owner", createdAt: new Date() };
  await database.insert(member).values([
    { id: randomUUID(), organizationId: tenants.tenantA, userId: resellerOwner, ...owner },
    { id: randomUUID(), organizationId: tenants.tenantB, userId: supplierOwner, ...owner },
  ]);
  const store = testStoreInput(tenants.tenantA, `cancel-ask-${randomUUID()}`);
  storeId = (await upsertStoreConnection(database, store)).id;
  supplier = await createTestSupplierProduct(database, {
    sku: `CANCEL-ASK-${randomUUID()}`,
    title: "Bolsa",
    costCents: 9500,
    suggestedPriceCents: 21_990,
  });
  await database
    .update(suppliers)
    .set({ organizationId: tenants.tenantB })
    .where(eq(suppliers.id, supplier.supplierId));
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
  await supplier.cleanup();
  await database.$client.end();
});

async function writeSale(externalOrderId: string, status: "paid" | "cancelled" | "shipped") {
  return upsertMarketplaceOrder(database, tenants.tenantA, storeId, {
    externalOrderId,
    status,
    totalCents: 21_990,
    marketplaceFeeCents: 0,
    buyerName: null,
    orderedAt: new Date(),
    items: [],
  });
}

/** A paid sale with one parcel of the supplier at `parcelStatus`. */
async function saleWithParcel(parcelStatus: FulfillmentStatus) {
  const externalOrderId = `ASK-${randomUUID().slice(0, 8)}`;
  const { orderId } = await writeSale(externalOrderId, "paid");
  const [shipment] = await database
    .insert(orderShipments)
    .values({
      tenantId: tenants.tenantA,
      orderId,
      supplierId: supplier.supplierId,
      address: testAddress,
      items: [{ orderItemId: randomUUID(), title: "Bolsa caramelo", sku: "BOLSA", quantity: 1 }],
      status: parcelStatus,
      carrier: "Correios",
      trackingCode: "QB000000001BR",
    })
    .returning({ id: orderShipments.id });
  if (shipment === undefined) {
    throw new Error("Parcel not created");
  }
  return { externalOrderId, orderId, shipmentId: shipment.id };
}

function change(externalOrderId: string, now = new Date()) {
  return { storeConnectionId: storeId, externalOrderIds: [externalOrderId], now };
}

async function storedOrder(orderId: string) {
  return database.query.orders.findFirst({
    where: eq(orders.id, orderId),
    columns: { status: true, cancelRequestedAt: true },
  });
}

async function requestsInBell(tenantId: string, userId: string) {
  const { events } = await listNotificationEvents(database, {
    tenantId,
    userId,
    reviewableSince: new Date(0),
  });
  return events.filter((event) => event.kind === "cancel_requested");
}

async function pushNotices(shipmentId: string) {
  const rows = await database
    .select({
      recipientId: notificationDeliveries.recipientId,
      dedupeKey: notificationDeliveries.dedupeKey,
    })
    .from(notificationDeliveries)
    .where(
      and(
        eq(notificationDeliveries.tenantId, tenants.tenantB),
        eq(notificationDeliveries.channel, "push"),
      ),
    );
  return rows
    .filter((row) => row.dedupeKey.startsWith(`shipment:${shipmentId}:cancel_requested:`))
    .map((row) => row.recipientId);
}

function moveTo(shipmentId: string, status: "accepted" | "picking" | "shipped") {
  const tracking =
    status === "shipped"
      ? { carrier: "Correios", trackingCode: "QB000000001BR" }
      : { carrier: "", trackingCode: "" };
  return updateShipment(
    database,
    { shipmentId, status, ...tracking, trackingUrl: "", note: "" },
    { supplierId: supplier.supplierId },
  );
}

function parcelOf(shipmentId: string) {
  return getSupplierPanelShipment(database, { supplierId: supplier.supplierId, shipmentId });
}

describe("a buyer's request to cancel", () => {
  it("tells the supplier and the reseller once and keeps the sale paid", async () => {
    const sale = await saleWithParcel("accepted");
    const askedAt = new Date();

    const first = await startCancelRequests(database, change(sale.externalOrderId, askedAt));
    const repeated = await startCancelRequests(database, change(sale.externalOrderId));

    expect([first, repeated]).toEqual([1, 0]);
    expect(await storedOrder(sale.orderId)).toEqual({ status: "paid", cancelRequestedAt: askedAt });
    expect(await pushNotices(sale.shipmentId)).toEqual([supplierOwner]);
    expect(await requestsInBell(tenants.tenantB, supplierOwner)).toEqual([
      expect.objectContaining({ entityId: sale.shipmentId, viewer: "supplier", at: askedAt }),
    ]);
    expect(await requestsInBell(tenants.tenantA, resellerOwner)).toEqual([
      expect.objectContaining({
        entityId: sale.orderId,
        viewer: "reseller",
        stage: "with_supplier",
      }),
    ]);
    await endCancelRequests(database, change(sale.externalOrderId));
  });

  it("stays in the bell after the list is cleared, until the marketplace decides", async () => {
    const sale = await saleWithParcel("accepted");
    await startCancelRequests(database, change(sale.externalOrderId, new Date(Date.now() - 1000)));

    await clearNotifications(database, { tenantId: tenants.tenantB, userId: supplierOwner });

    expect(await requestsInBell(tenants.tenantB, supplierOwner)).toHaveLength(1);
    await endCancelRequests(database, change(sale.externalOrderId));
  });

  it("holds the parcel until the request is refused or withdrawn, then releases it", async () => {
    const sale = await saleWithParcel("accepted");
    await startCancelRequests(database, change(sale.externalOrderId));

    const held = await parcelOf(sale.shipmentId);
    const refused = moveTo(sale.shipmentId, "picking");
    await expect(refused).rejects.toThrow(HOLD_REFUSALS.buyer_cancel_request);
    // Shopee reports the order as ready to ship again.
    await writeSale(sale.externalOrderId, "paid");
    const released = await parcelOf(sale.shipmentId);
    await moveTo(sale.shipmentId, "picking");

    expect(held.preparationHold).toBe("buyer_cancel_request");
    expect(released.preparationHold).toBeNull();
    expect(await requestsInBell(tenants.tenantB, supplierOwner)).toEqual([]);
    expect(await requestsInBell(tenants.tenantA, resellerOwner)).toEqual([]);
  });

  it("hands over to the cancelled sale when the marketplace accepts the request", async () => {
    const sale = await saleWithParcel("accepted");
    await startCancelRequests(database, change(sale.externalOrderId));

    await writeSale(sale.externalOrderId, "cancelled");
    const late = await startCancelRequests(database, change(sale.externalOrderId));

    expect(late).toBe(0);
    expect(await storedOrder(sale.orderId)).toEqual({
      status: "cancelled",
      cancelRequestedAt: null,
    });
    expect(await requestsInBell(tenants.tenantB, supplierOwner)).toEqual([]);
    expect(await requestsInBell(tenants.tenantA, resellerOwner)).toEqual([]);
  });

  it("notifies again when the buyer asks a second time after a refusal", async () => {
    const sale = await saleWithParcel("accepted");
    await startCancelRequests(database, change(sale.externalOrderId, new Date(Date.now() - 5000)));
    await endCancelRequests(database, change(sale.externalOrderId));

    await startCancelRequests(database, change(sale.externalOrderId));

    expect(await pushNotices(sale.shipmentId)).toEqual([supplierOwner, supplierOwner]);
    await endCancelRequests(database, change(sale.externalOrderId));
  });

  it("still records a parcel posted before the request", async () => {
    const sale = await saleWithParcel("ready");
    await startCancelRequests(database, change(sale.externalOrderId));

    await moveTo(sale.shipmentId, "shipped");

    expect((await parcelOf(sale.shipmentId)).status).toBe("shipped");
    await endCancelRequests(database, change(sale.externalOrderId));
  });

  it("tells only the reseller when the parcel had already left", async () => {
    const sale = await saleWithParcel("shipped");

    await startCancelRequests(database, change(sale.externalOrderId));

    expect(await pushNotices(sale.shipmentId)).toEqual([]);
    expect(await requestsInBell(tenants.tenantB, supplierOwner)).toEqual([]);
    expect(await requestsInBell(tenants.tenantA, resellerOwner)).toEqual([
      expect.objectContaining({ entityId: sale.orderId, stage: "shipped" }),
    ]);
    await endCancelRequests(database, change(sale.externalOrderId));
  });

  it("does not call the parcel late while the marketplace decides", async () => {
    const sale = await saleWithParcel("accepted");
    await database
      .update(orderShipments)
      .set({ dispatchDeadlineAt: new Date(Date.now() - 5 * 86_400_000) })
      .where(eq(orderShipments.id, sale.shipmentId));
    const scope = { supplierOrganizationId: tenants.tenantB };
    const before = await countParcelAlerts(database, scope);

    await startCancelRequests(database, change(sale.externalOrderId));

    expect(await countParcelAlerts(database, scope)).toBe(before - 1);
    await endCancelRequests(database, change(sale.externalOrderId));
  });
});
