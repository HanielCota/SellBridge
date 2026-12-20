import { randomUUID } from "node:crypto";
import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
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
import { listNotificationEvents } from "./notifications.ts";
import { upsertMarketplaceOrder } from "./orders.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
/** The reseller's own stock (tenant A ships it herself). */
let ownStock: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let storeId = "";
let resellerOwner = "";
let supplierOwner = "";

/** Tenant A is the reseller; tenant B is the supplier's own organization (its panel account). */
beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  users = await createTestUsers(database, 2);
  [resellerOwner = "", supplierOwner = ""] = users.ids;
  await database.insert(member).values([
    {
      id: randomUUID(),
      organizationId: tenants.tenantA,
      userId: resellerOwner,
      role: "owner",
      createdAt: new Date(),
    },
    {
      id: randomUUID(),
      organizationId: tenants.tenantB,
      userId: supplierOwner,
      role: "owner",
      createdAt: new Date(),
    },
  ]);
  storeId = (
    await upsertStoreConnection(database, testStoreInput(tenants.tenantA, `undone-${randomUUID()}`))
  ).id;
  supplier = await createTestSupplierProduct(database, {
    sku: `UNDONE-${randomUUID()}`,
    title: "Bolsa",
    costCents: 9500,
    suggestedPriceCents: 21_990,
  });
  await database
    .update(suppliers)
    .set({ organizationId: tenants.tenantB })
    .where(eq(suppliers.id, supplier.supplierId));
  ownStock = await createTestSupplierProduct(database, {
    sku: `UNDONE-OWN-${randomUUID()}`,
    title: "Boné",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  await database
    .update(suppliers)
    .set({ catalogKind: "seller", ownerTenantId: tenants.tenantA })
    .where(eq(suppliers.id, ownStock.supplierId));
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
  await supplier.cleanup();
  await ownStock.cleanup();
  await database.$client.end();
});

type SaleStatus = "paid" | "delivered" | "cancelled" | "returned";

async function writeSale(externalOrderId: string, status: SaleStatus) {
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

/** A sale at `saleStatus` with one parcel of `supplierId` (the supplier by default) at `parcelStatus`. */
async function saleWithParcel(
  saleStatus: SaleStatus,
  parcelStatus: FulfillmentStatus,
  supplierId = supplier.supplierId,
) {
  const externalOrderId = `UNDONE-${randomUUID().slice(0, 8)}`;
  const { orderId } = await writeSale(externalOrderId, saleStatus);
  const [shipment] = await database
    .insert(orderShipments)
    .values({
      tenantId: tenants.tenantA,
      orderId,
      supplierId,
      address: testAddress,
      items: [{ orderItemId: randomUUID(), title: "Bolsa caramelo", sku: "BOLSA", quantity: 1 }],
      status: parcelStatus,
      carrier: "Correios",
      trackingCode: "QB000000001BR",
    })
    .returning({ id: orderShipments.id });
  if (shipment === undefined) {
    throw new Error("envio não criado");
  }
  return { externalOrderId, orderId, shipmentId: shipment.id };
}

async function pushRecipients(dedupeKey: string) {
  const rows = await database
    .select({ recipientId: notificationDeliveries.recipientId })
    .from(notificationDeliveries)
    .where(
      and(
        eq(notificationDeliveries.dedupeKey, dedupeKey),
        eq(notificationDeliveries.channel, "push"),
      ),
    );
  return rows.map((row) => row.recipientId);
}

async function bellOf(tenantId: string, userId: string) {
  const { events } = await listNotificationEvents(database, {
    tenantId,
    userId,
    reviewableSince: new Date(0),
  });
  return events;
}

describe("a sale undone after its parcel left the supplier", () => {
  it("tells the reseller and the supplier when the sale is cancelled after shipping", async () => {
    const sale = await saleWithParcel("paid", "shipped");

    await writeSale(sale.externalOrderId, "cancelled");

    expect(await pushRecipients(`order:${sale.orderId}:undone:cancelled`)).toEqual([resellerOwner]);
    expect(await pushRecipients(`shipment:${sale.shipmentId}:undone:cancelled`)).toEqual([
      supplierOwner,
    ]);
    const resellerBell = await bellOf(tenants.tenantA, resellerOwner);
    expect(resellerBell).toContainEqual(
      expect.objectContaining({ kind: "sale_undone", entityId: sale.orderId, undo: "cancelled" }),
    );
    const supplierBell = await bellOf(tenants.tenantB, supplierOwner);
    expect(supplierBell).toContainEqual(
      expect.objectContaining({
        kind: "sale_undone",
        entityId: sale.shipmentId,
        viewer: "supplier",
      }),
    );
  });

  it("tells both sides a delivered sale was returned and stops calling it delivered", async () => {
    const sale = await saleWithParcel("delivered", "delivered");

    await writeSale(sale.externalOrderId, "returned");

    expect(await pushRecipients(`order:${sale.orderId}:undone:returned`)).toEqual([resellerOwner]);
    expect(await pushRecipients(`shipment:${sale.shipmentId}:undone:returned`)).toEqual([
      supplierOwner,
    ]);
    const resellerBell = await bellOf(tenants.tenantA, resellerOwner);
    expect(resellerBell).toContainEqual(
      expect.objectContaining({ kind: "sale_undone", entityId: sale.orderId, undo: "returned" }),
    );
    expect(resellerBell).not.toContainEqual(
      expect.objectContaining({ kind: "order_delivered", entityId: sale.orderId }),
    );
    // The delivered parcel sits in the supplier's "Encerrados", so the entry opens that tab.
    const supplierBell = await bellOf(tenants.tenantB, supplierOwner);
    expect(supplierBell).toContainEqual(
      expect.objectContaining({
        kind: "sale_undone",
        entityId: sale.shipmentId,
        supplierTab: "closed",
      }),
    );
  });

  it("sends no undone notice for a parcel that never left the supplier", async () => {
    const sale = await saleWithParcel("paid", "accepted");

    await writeSale(sale.externalOrderId, "cancelled");

    expect(await pushRecipients(`order:${sale.orderId}:undone:cancelled`)).toEqual([]);
    const resellerBell = await bellOf(tenants.tenantA, resellerOwner);
    expect(resellerBell).not.toContainEqual(
      expect.objectContaining({ kind: "sale_undone", entityId: sale.orderId }),
    );
  });

  it("leaves a sale whose own-stock parcel left without the supplier notice", async () => {
    const sale = await saleWithParcel("paid", "shipped", ownStock.supplierId);

    await writeSale(sale.externalOrderId, "cancelled");

    expect(await pushRecipients(`order:${sale.orderId}:undone:cancelled`)).toEqual([]);
    const resellerBell = await bellOf(tenants.tenantA, resellerOwner);
    expect(resellerBell).not.toContainEqual(
      expect.objectContaining({ kind: "sale_undone", entityId: sale.orderId }),
    );
  });
});
