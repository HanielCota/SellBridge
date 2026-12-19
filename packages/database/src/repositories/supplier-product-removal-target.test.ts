import { randomUUID } from "node:crypto";
import { hasErrorCode } from "@sellbridge/shared/errors";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  listingTargets,
  orderItems,
  orders,
  productModelColors,
  productModelSizes,
  productModels,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  publishTestProduct,
  type TestSeller,
  testStoreInput,
} from "../testing/fixtures.ts";
import { upsertStoreConnection } from "./stores.ts";
import {
  listSupplierRemovedGroups,
  loadSupplierRemovalImpact,
  removeSupplierTarget,
  restoreSupplierRemoval,
} from "./supplier-product-removal-target.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let reseller: TestSeller;
const supplierIds: string[] = [];
const PAGE = { page: 1, pageSize: 25 };

async function newProduct() {
  const product = await createTestSupplierProduct(database, {
    sku: `DEL-${randomUUID().slice(0, 8)}`,
    title: "Camiseta Azul",
    costCents: 1_500,
    suggestedPriceCents: 3_990,
    stock: 5,
  });
  supplierIds.push(product.supplierId);
  return { supplierId: product.supplierId, productId: product.productId };
}

async function newGrid() {
  const { supplierId } = await newProduct();
  const [model] = await database
    .insert(productModels)
    .values({ supplierId, code: `GRADE-${randomUUID().slice(0, 6)}`, title: "Camiseta Grade" })
    .returning({ id: productModels.id });
  if (model === undefined) {
    throw new Error("model not created");
  }
  await database
    .insert(productModelColors)
    .values({ modelId: model.id, name: "Preto", position: 0 });
  await database.insert(productModelSizes).values([
    { modelId: model.id, name: "P", position: 0 },
    { modelId: model.id, name: "M", position: 1 },
  ]);
  const rows = await database
    .insert(supplierProducts)
    .values(
      ["P", "M"].map((size) => ({
        supplierId,
        modelId: model.id,
        color: "Preto",
        size,
        sku: `GRADE-${size}-${randomUUID().slice(0, 6)}`,
        title: `Camiseta Grade Preto ${size}`,
        costCents: 1_500,
        suggestedPriceCents: 3_990,
        stock: 5,
      })),
    )
    .returning({ id: supplierProducts.id });
  return { supplierId, modelId: model.id, productIds: rows.map((row) => row.id) };
}

async function openOrderFor(productId: string, status: "paid" | "shipped") {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: reseller.tenantId,
      storeConnectionId: reseller.storeId,
      externalOrderId: `ORD-${randomUUID().slice(0, 8)}`,
      status,
      totalCents: 3_990,
      marketplaceFeeCents: 500,
      buyerName: "Comprador Teste",
      orderedAt: new Date("2026-12-10T12:00:00Z"),
    })
    .returning({ id: orders.id });
  if (order === undefined) {
    throw new Error("order not created");
  }
  await database.insert(orderItems).values({
    tenantId: reseller.tenantId,
    orderId: order.id,
    supplierProductId: productId,
    title: "Camiseta Azul",
    quantity: 1,
    unitPriceCents: 3_990,
    unitCostCents: 1_500,
  });
}

async function removedAtOf(productIds: string[]) {
  const rows = await database
    .select({ removedAt: supplierProducts.removedAt, active: supplierProducts.active })
    .from(supplierProducts)
    .where(inArray(supplierProducts.id, productIds));
  return rows;
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  const [tenantId] = tenants.ids;
  if (tenantId === undefined) {
    throw new Error("tenant not created");
  }
  const store = await upsertStoreConnection(database, testStoreInput(tenantId, `shop-${tenantId}`));
  reseller = { tenantId, storeId: store.id };
});

afterAll(async () => {
  await tenants.cleanup();
  await database.delete(suppliers).where(inArray(suppliers.id, supplierIds));
  await database.$client.end();
});

describe("loadSupplierRemovalImpact", () => {
  it("says a product nobody listed or sold goes for good and touches nothing", async () => {
    const target = await newProduct();

    const impact = await loadSupplierRemovalImpact(database, target);

    expect(impact).toEqual({ liveListings: 0, resellers: 0, openOrders: 0, forGood: true });
  });

  it("counts the live listings and only the orders still to ship", async () => {
    const target = await newProduct();
    await publishTestProduct(database, target.productId, [reseller]);
    await openOrderFor(target.productId, "paid");
    await openOrderFor(target.productId, "shipped");

    const impact = await loadSupplierRemovalImpact(database, target);

    expect(impact).toEqual({ liveListings: 1, resellers: 1, openOrders: 1, forGood: false });
  });

  it("treats another supplier's product as not found", async () => {
    const owner = await newProduct();
    const intruder = await newProduct();

    const error = await errorOf(
      loadSupplierRemovalImpact(database, {
        supplierId: intruder.supplierId,
        productId: owner.productId,
      }),
    );

    expect(hasErrorCode(error, "NOT_FOUND")).toBe(true);
  });
});

describe("removeSupplierTarget", () => {
  it("keeps a listed product, pauses its listing, and restores it off sale", async () => {
    const target = await newProduct();
    await publishTestProduct(database, target.productId, [reseller]);

    const result = await removeSupplierTarget(database, target);
    await restoreSupplierRemoval(database, target);

    expect(result).toEqual({ kept: true, pausedTargets: 1 });
    expect(await removedAtOf([target.productId])).toEqual([{ removedAt: null, active: false }]);
  });

  it("hides every combination of a sold grid and lists the grid once", async () => {
    const grid = await newGrid();
    const [sold] = grid.productIds;
    if (sold === undefined) {
      throw new Error("grid has no combination");
    }
    await openOrderFor(sold, "paid");
    const target = { supplierId: grid.supplierId, modelId: grid.modelId };

    const result = await removeSupplierTarget(database, target);
    const removed = await listSupplierRemovedGroups(database, grid.supplierId, PAGE);

    expect(result.kept).toBe(true);
    const rows = await removedAtOf(grid.productIds);
    expect(rows.map((row) => row.active)).toEqual([false, false]);
    expect(rows.every((row) => row.removedAt instanceof Date)).toBe(true);
    expect(removed.items).toEqual([
      expect.objectContaining({ modelId: grid.modelId, title: "Camiseta Grade", combinations: 2 }),
    ]);
  });

  it("pauses only the selected product's listings", async () => {
    const target = await newProduct();
    const [other] = await database
      .insert(supplierProducts)
      .values({
        supplierId: target.supplierId,
        sku: `DEL-OTHER-${randomUUID().slice(0, 8)}`,
        title: "Outro produto",
        costCents: 1500,
        suggestedPriceCents: 3990,
        stock: 5,
      })
      .returning({ id: supplierProducts.id });
    if (other === undefined) throw new Error("other product not created");
    await publishTestProduct(database, target.productId, [reseller]);
    const published = await publishTestProduct(database, other.id, [reseller]);
    const targetId = published.get(reseller.tenantId);
    if (targetId === undefined) throw new Error("other target not published");
    await database
      .update(supplierProducts)
      .set({ active: false })
      .where(eq(supplierProducts.id, other.id));

    expect(await removeSupplierTarget(database, target)).toEqual({ kept: true, pausedTargets: 1 });
    const [untouched] = await database
      .select({ status: listingTargets.status })
      .from(listingTargets)
      .where(eq(listingTargets.id, targetId));
    expect(untouched?.status).toBe("published");
  });

  it("hides a grid with a live listing and pauses that listing", async () => {
    const grid = await newGrid();
    const [listed] = grid.productIds;
    if (listed === undefined) throw new Error("grid has no combination");
    const published = await publishTestProduct(database, listed, [reseller]);
    const targetId = published.get(reseller.tenantId);
    if (targetId === undefined) throw new Error("grid target not published");
    const target = { supplierId: grid.supplierId, modelId: grid.modelId };

    const result = await removeSupplierTarget(database, target);

    expect(result).toEqual({ kept: true, pausedTargets: 1 });
    const [paused] = await database
      .select({ status: listingTargets.status })
      .from(listingTargets)
      .where(eq(listingTargets.id, targetId));
    expect(paused?.status).toBe("paused");
  });

  it("keeps another supplier's product and grid untouched", async () => {
    const product = await newProduct();
    const grid = await newGrid();
    const stranger = (await newProduct()).supplierId;

    const productError = await errorOf(
      removeSupplierTarget(database, { supplierId: stranger, productId: product.productId }),
    );
    const gridError = await errorOf(
      removeSupplierTarget(database, { supplierId: stranger, modelId: grid.modelId }),
    );

    expect(hasErrorCode(productError, "NOT_FOUND")).toBe(true);
    expect(hasErrorCode(gridError, "NOT_FOUND")).toBe(true);
    expect(await removedAtOf([product.productId, ...grid.productIds])).toHaveLength(3);
  });

  it("deletes an unused grid with all its combinations", async () => {
    const grid = await newGrid();

    expect(await removeSupplierTarget(database, grid)).toEqual({ kept: false, pausedTargets: 0 });
    expect(await removedAtOf(grid.productIds)).toEqual([]);
  });

  it("requires the whole grid when a single combination is selected", async () => {
    const grid = await newGrid();
    const [productId] = grid.productIds;
    if (productId === undefined) throw new Error("grid has no combination");
    const target = { supplierId: grid.supplierId, productId };

    expect(hasErrorCode(await errorOf(removeSupplierTarget(database, target)), "NOT_FOUND")).toBe(
      true,
    );
    expect(await removedAtOf(grid.productIds)).toHaveLength(2);
  });

  it("restores every combination of a grid", async () => {
    const grid = await newGrid();
    const target = { supplierId: grid.supplierId, modelId: grid.modelId };
    const [sold] = grid.productIds;
    if (sold === undefined) throw new Error("grid has no combination");
    await openOrderFor(sold, "paid");
    await removeSupplierTarget(database, target);

    await restoreSupplierRemoval(database, target);

    const rows = await removedAtOf(grid.productIds);
    expect(rows.every((row) => row.removedAt === null)).toBe(true);
  });

  it("refuses to restore what was never deleted", async () => {
    const target = await newProduct();

    const error = await errorOf(restoreSupplierRemoval(database, target));

    expect(hasErrorCode(error, "NOT_FOUND")).toBe(true);
    const [stored] = await database
      .select({ removedAt: supplierProducts.removedAt })
      .from(supplierProducts)
      .where(eq(supplierProducts.id, target.productId));
    expect(stored?.removedAt).toBeNull();
  });
});
