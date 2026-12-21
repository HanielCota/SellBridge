import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orderItems, orders, supplierProducts } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { forwardOrder } from "./fulfillment.ts";
import { restoreMarkedStock, setParcelProductsStock } from "./out-of-stock-stock.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let otherSupplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let storeId = "";

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  supplier = await createTestSupplierProduct(database, {
    sku: `OSZ-${randomUUID().slice(0, 6)}`,
    title: "Camiseta",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  otherSupplier = await createTestSupplierProduct(database, {
    sku: `OSZ-${randomUUID().slice(0, 6)}`,
    title: "Boné de outro fornecedor",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  storeId = (await upsertStoreConnection(database, testStoreInput(tenants.tenantA, randomUUID())))
    .id;
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
  await otherSupplier.cleanup();
  await database.$client.end();
});

async function productWithStock(
  supplierId: string,
  stock: number,
  erpProductId: number | null = null,
): Promise<string> {
  const [product] = await database
    .insert(supplierProducts)
    .values({
      supplierId,
      sku: `OSZ-${randomUUID().slice(0, 8)}`,
      title: "Produto",
      costCents: 1000,
      suggestedPriceCents: 5000,
      stock,
      erpProductId,
    })
    .returning({ id: supplierProducts.id });
  if (product === undefined) throw new Error("No product");
  return product.id;
}

async function stockOf(productId: string): Promise<number | undefined> {
  const [row] = await database
    .select({ stock: supplierProducts.stock })
    .from(supplierProducts)
    .where(eq(supplierProducts.id, productId));
  return row?.stock;
}

/** A forwarded paid order with one item per product; returns its parcel and item ids. */
async function parcelOf(productIds: string[]): Promise<{ shipmentId: string; itemIds: string[] }> {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenants.tenantA,
      storeConnectionId: storeId,
      externalOrderId: `OSZ-${randomUUID().slice(0, 8)}`,
      status: "paid",
      totalCents: 5000,
      orderedAt: new Date(),
    })
    .returning();
  if (order === undefined) throw new Error("No order");
  const items = await database
    .insert(orderItems)
    .values(
      productIds.map((supplierProductId) => ({
        tenantId: tenants.tenantA,
        orderId: order.id,
        supplierProductId,
        title: "Produto",
        quantity: 1,
        unitPriceCents: 5000,
        unitCostCents: 1000,
      })),
    )
    .returning({ id: orderItems.id });
  const [link] = await forwardOrder(database, tenants.tenantA, {
    orderId: order.id,
    address: testAddress,
    notes: "",
  });
  if (link === undefined) throw new Error("No shipment");
  return { shipmentId: link.shipmentId, itemIds: items.map((item) => item.id) };
}

const zeroLeft = (itemIds: readonly string[]) =>
  itemIds.map((orderItemId) => ({ orderItemId, unitsLeft: 0 }));

describe("setParcelProductsStock", () => {
  it("drops the parcel's product to zero and keeps its count for the undo", async () => {
    const productId = await productWithStock(supplier.supplierId, 5);
    const parcel = await parcelOf([productId]);

    const changes = await setParcelProductsStock(database, {
      supplierId: supplier.supplierId,
      shipmentId: parcel.shipmentId,
      items: zeroLeft(parcel.itemIds),
    });

    expect(await stockOf(productId)).toBe(0);
    expect(changes).toEqual([
      { productId, title: "Produto", previousStock: 5, newStock: 0, followsErp: false },
    ]);
  });

  it("takes the units the supplier says are still on the shelf", async () => {
    const productId = await productWithStock(supplier.supplierId, 5);
    const parcel = await parcelOf([productId]);

    await setParcelProductsStock(database, {
      supplierId: supplier.supplierId,
      shipmentId: parcel.shipmentId,
      items: parcel.itemIds.map((orderItemId) => ({ orderItemId, unitsLeft: 2 })),
    });

    expect(await stockOf(productId)).toBe(2);
  });

  it("stops a product that follows Bling at zero whatever count is typed", async () => {
    const productId = await productWithStock(supplier.supplierId, 5, 123);
    const parcel = await parcelOf([productId]);

    const changes = await setParcelProductsStock(database, {
      supplierId: supplier.supplierId,
      shipmentId: parcel.shipmentId,
      items: parcel.itemIds.map((orderItemId) => ({ orderItemId, unitsLeft: 4 })),
    });

    expect(await stockOf(productId)).toBe(0);
    expect(changes[0]?.followsErp).toBe(true);
  });

  it("leaves the products the supplier did not pick on sale", async () => {
    const gone = await productWithStock(supplier.supplierId, 3);
    const kept = await productWithStock(supplier.supplierId, 4);
    const parcel = await parcelOf([gone, kept]);

    await setParcelProductsStock(database, {
      supplierId: supplier.supplierId,
      shipmentId: parcel.shipmentId,
      items: zeroLeft(parcel.itemIds.slice(0, 1)),
    });

    expect(await stockOf(gone)).toBe(0);
    expect(await stockOf(kept)).toBe(4);
  });

  it("never touches an item from another parcel or another supplier's product", async () => {
    const mine = await productWithStock(supplier.supplierId, 2);
    const theirs = await productWithStock(otherSupplier.supplierId, 6);
    const myParcel = await parcelOf([mine]);
    const theirParcel = await parcelOf([theirs]);

    const changes = await setParcelProductsStock(database, {
      supplierId: supplier.supplierId,
      shipmentId: myParcel.shipmentId,
      items: zeroLeft(theirParcel.itemIds),
    });

    expect(changes).toEqual([]);
    expect(await stockOf(theirs)).toBe(6);
    expect(await stockOf(mine)).toBe(2);
  });
});

describe("restoreMarkedStock", () => {
  it("gives the count back while the product still holds the count the mark wrote", async () => {
    const productId = await productWithStock(supplier.supplierId, 2);

    const restored = await restoreMarkedStock(database, {
      supplierId: supplier.supplierId,
      products: [{ productId, previousStock: 7, newStock: 2 }],
    });

    expect(restored).toEqual([productId]);
    expect(await stockOf(productId)).toBe(7);
  });

  it("keeps a count written after the mark and another supplier's product", async () => {
    const recounted = await productWithStock(supplier.supplierId, 9);
    const theirs = await productWithStock(otherSupplier.supplierId, 0);

    const restored = await restoreMarkedStock(database, {
      supplierId: supplier.supplierId,
      products: [
        { productId: recounted, previousStock: 7, newStock: 0 },
        { productId: theirs, previousStock: 7, newStock: 0 },
      ],
    });

    expect(restored).toEqual([]);
    expect(await stockOf(recounted)).toBe(9);
    expect(await stockOf(theirs)).toBe(0);
  });
});
