import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { orderItems, orders, suppliers } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { forwardOrder } from "./fulfillment.ts";
import { findOrderLabelParcels, supplierShipsOrder } from "./order-label-parcels.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let otherSupplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let ownSource: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let storeId = "";

/** A paid Mercado Livre order, not forwarded yet, with one line per product, in the given cart. */
async function soldOrder(productIds: readonly string[], packId: string | null = null) {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenants.tenantA,
      storeConnectionId: storeId,
      externalOrderId: `PED-${randomUUID().slice(0, 8)}`,
      marketplacePackId: packId,
      status: "paid",
      totalCents: 5000,
      orderedAt: new Date(),
    })
    .returning({ id: orders.id });
  if (order === undefined) throw new Error("No order");
  await database.insert(orderItems).values(
    productIds.map((supplierProductId) => ({
      tenantId: tenants.tenantA,
      orderId: order.id,
      supplierProductId,
      title: "Camiseta",
      quantity: 1,
      unitPriceCents: 5000,
      unitCostCents: 1000,
    })),
  );
  return order.id;
}

/** The same order, forwarded to its suppliers. */
async function forwardedOrder(productIds: readonly string[], packId: string | null = null) {
  const orderId = await soldOrder(productIds, packId);
  await forwardOrder(database, tenants.tenantA, { orderId, address: testAddress, notes: "" });
  return orderId;
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  supplier = await createTestSupplierProduct(database, {
    sku: `LABEL-${randomUUID().slice(0, 6)}`,
    title: "Camiseta",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  otherSupplier = await createTestSupplierProduct(database, {
    sku: `LABEL-${randomUUID().slice(0, 6)}`,
    title: "Calça",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  ownSource = await createTestSupplierProduct(database, {
    sku: `LABEL-${randomUUID().slice(0, 6)}`,
    title: "Boné",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  await database
    .update(suppliers)
    .set({ catalogKind: "seller", ownerTenantId: tenants.tenantA })
    .where(eq(suppliers.id, ownSource.supplierId));
  storeId = (
    await upsertStoreConnection(database, {
      ...testStoreInput(tenants.tenantA, randomUUID()),
      marketplace: "mercado_livre",
    })
  ).id;
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
  await otherSupplier.cleanup();
  await ownSource.cleanup();
  await database.$client.end();
});

describe("findOrderLabelParcels", () => {
  it("counts only the order's own parcel when it was bought alone", async () => {
    const orderId = await forwardedOrder([supplier.productId]);

    const parcels = await findOrderLabelParcels(database, tenants.tenantA, orderId);

    expect(parcels).toEqual({ parcelCount: 1, supplierIds: [supplier.supplierId] });
  });

  it("counts both parcels of an order split between suppliers", async () => {
    const orderId = await forwardedOrder([supplier.productId, otherSupplier.productId]);

    const parcels = await findOrderLabelParcels(database, tenants.tenantA, orderId);

    expect(parcels.parcelCount).toBe(2);
    expect(parcels.supplierIds.toSorted()).toEqual(
      [supplier.supplierId, otherSupplier.supplierId].toSorted(),
    );
  });

  it("counts the suppliers of the other orders in the same cart", async () => {
    const packId = `PACK-${randomUUID().slice(0, 8)}`;
    const orderId = await forwardedOrder([supplier.productId], packId);
    await forwardedOrder([otherSupplier.productId], packId);
    await forwardedOrder([otherSupplier.productId], `PACK-${randomUUID().slice(0, 8)}`);

    const parcels = await findOrderLabelParcels(database, tenants.tenantA, orderId);

    expect(parcels.parcelCount).toBe(1);
    expect(parcels.supplierIds.toSorted()).toEqual(
      [supplier.supplierId, otherSupplier.supplierId].toSorted(),
    );
  });

  it("finds nothing for another tenant's order", async () => {
    const orderId = await forwardedOrder([supplier.productId]);

    const parcels = await findOrderLabelParcels(database, tenants.tenantB, orderId);

    expect(parcels).toEqual({ parcelCount: 0, supplierIds: [] });
  });
});

describe("supplierShipsOrder", () => {
  it("is true when a supplier ships a parcel of the order", async () => {
    const orderId = await forwardedOrder([supplier.productId]);

    const result = await supplierShipsOrder(database, tenants.tenantA, orderId);

    expect(result).toBe(true);
  });

  it("is false when the reseller ships every parcel themselves", async () => {
    const orderId = await forwardedOrder([ownSource.productId]);

    const result = await supplierShipsOrder(database, tenants.tenantA, orderId);

    expect(result).toBe(false);
  });

  it("is true for an order with the reseller's own parcel and a supplier's", async () => {
    const orderId = await forwardedOrder([ownSource.productId, supplier.productId]);

    const result = await supplierShipsOrder(database, tenants.tenantA, orderId);

    expect(result).toBe(true);
  });

  it("is true for an order not forwarded yet with an item of a supplier's product", async () => {
    const orderId = await soldOrder([ownSource.productId, supplier.productId]);

    const result = await supplierShipsOrder(database, tenants.tenantA, orderId);

    expect(result).toBe(true);
  });

  it("is false for an order not forwarded yet with only the reseller's own items", async () => {
    const orderId = await soldOrder([ownSource.productId]);

    const result = await supplierShipsOrder(database, tenants.tenantA, orderId);

    expect(result).toBe(false);
  });

  it("is false for another tenant's order", async () => {
    const orderId = await soldOrder([supplier.productId]);

    const result = await supplierShipsOrder(database, tenants.tenantB, orderId);

    expect(result).toBe(false);
  });
});
