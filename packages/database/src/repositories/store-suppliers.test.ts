import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orderItems, orders, suppliers } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { ensureSellerCatalog } from "./seller-catalog.ts";
import {
  addStoreSupplier,
  assertStoresSellSupplier,
  assignStoreSupplier,
  findStoreSuppliers,
  findStoreSuppliersVisibleTo,
  previewStoreSupplierRemoval,
} from "./store-suppliers.ts";
import { listStoreConnections, upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplierOne: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let supplierTwo: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let storeA = "";

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  supplierOne = await createTestSupplierProduct(database, {
    sku: `SS1-${tenants.tenantA}`,
    title: "Produto do fornecedor um",
    costCents: 1000,
    suggestedPriceCents: 2000,
  });
  supplierTwo = await createTestSupplierProduct(database, {
    sku: `SS2-${tenants.tenantA}`,
    title: "Produto do fornecedor dois",
    costCents: 1000,
    suggestedPriceCents: 2000,
  });
  const input = testStoreInput(tenants.tenantA, `shop-supplier-${tenants.tenantA}`);
  storeA = (await upsertStoreConnection(database, input)).id;
});

afterAll(async () => {
  await tenants.cleanup();
  await supplierOne.cleanup();
  await supplierTwo.cleanup();
  await database.$client.end();
});

describe("store supplier", () => {
  it("starts pending and refuses publishing until the seller picks a supplier", async () => {
    const [store] = await listStoreConnections(database, tenants.tenantA);
    expect(store?.supplierIds).toEqual([]);
    await expect(
      assertStoresSellSupplier(database, tenants.tenantA, [storeA], supplierOne.supplierId),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("accepts only the products of the supplier linked to the shop", async () => {
    await assignStoreSupplier(database, {
      tenantId: tenants.tenantA,
      storeConnectionId: storeA,
      supplierId: supplierOne.supplierId,
    });
    const [store] = await listStoreConnections(database, tenants.tenantA);
    expect(store?.supplierIds).toEqual([supplierOne.supplierId]);
    await expect(
      assertStoresSellSupplier(database, tenants.tenantA, [storeA], supplierOne.supplierId),
    ).resolves.toBeUndefined();
    await expect(
      assertStoresSellSupplier(database, tenants.tenantA, [storeA], supplierTwo.supplierId),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringMatching(/não vende os produtos deste fornecedor/),
    });
  });

  it("lets each shop of a seller sell its own suppliers, two on one shop and another on the next", async () => {
    const supplierThree = await createTestSupplierProduct(database, {
      sku: `SS3-${tenants.tenantA}`,
      title: "Produto do fornecedor três",
      costCents: 1000,
      suggestedPriceCents: 2000,
    });
    const shopeeShop = (
      await upsertStoreConnection(
        database,
        testStoreInput(tenants.tenantA, `shop-two-suppliers-${tenants.tenantA}`),
      )
    ).id;
    const mercadoLivreShop = (
      await upsertStoreConnection(
        database,
        testStoreInput(tenants.tenantA, `shop-third-supplier-${tenants.tenantA}`),
      )
    ).id;
    const link = (storeConnectionId: string, supplierId: string) => ({
      tenantId: tenants.tenantA,
      storeConnectionId,
      supplierId,
    });

    await assignStoreSupplier(database, link(shopeeShop, supplierOne.supplierId));
    await addStoreSupplier(database, link(shopeeShop, supplierTwo.supplierId));
    await assignStoreSupplier(database, link(mercadoLivreShop, supplierThree.supplierId));

    const sells = (storeConnectionId: string, supplierId: string) =>
      assertStoresSellSupplier(database, tenants.tenantA, [storeConnectionId], supplierId);
    await expect(sells(shopeeShop, supplierOne.supplierId)).resolves.toBeUndefined();
    await expect(sells(shopeeShop, supplierTwo.supplierId)).resolves.toBeUndefined();
    await expect(sells(shopeeShop, supplierThree.supplierId)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(sells(mercadoLivreShop, supplierThree.supplierId)).resolves.toBeUndefined();
    await expect(sells(mercadoLivreShop, supplierOne.supplierId)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await supplierThree.cleanup();
  });

  it("counts the shop's orders of a supplier not shipped yet before it is removed", async () => {
    const shop = (
      await upsertStoreConnection(
        database,
        testStoreInput(tenants.tenantA, `shop-open-orders-${tenants.tenantA}`),
      )
    ).id;
    const sell = async (status: "pending" | "paid" | "shipped", productId: string) => {
      const [order] = await database
        .insert(orders)
        .values({
          tenantId: tenants.tenantA,
          storeConnectionId: shop,
          externalOrderId: `OPEN-${randomUUID()}`,
          status,
          totalCents: 2000,
          orderedAt: new Date(),
        })
        .returning({ id: orders.id });
      if (order === undefined) {
        throw new Error("pedido não criado");
      }
      await database.insert(orderItems).values({
        tenantId: tenants.tenantA,
        orderId: order.id,
        supplierProductId: productId,
        title: "Produto",
        quantity: 1,
        unitPriceCents: 2000,
        unitCostCents: 1000,
      });
    };
    await sell("pending", supplierOne.productId);
    await sell("paid", supplierOne.productId);
    await sell("shipped", supplierOne.productId);
    await sell("paid", supplierTwo.productId);

    const preview = await previewStoreSupplierRemoval(database, {
      tenantId: tenants.tenantA,
      storeConnectionId: shop,
      supplierId: supplierOne.supplierId,
    });

    expect(preview.openOrders).toBe(2);
  });

  it("refuses linking a shop of another tenant", async () => {
    await expect(
      assignStoreSupplier(database, {
        tenantId: tenants.tenantB,
        storeConnectionId: storeA,
        supplierId: supplierTwo.supplierId,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses an inactive supplier", async () => {
    await database
      .update(suppliers)
      .set({ active: false })
      .where(eq(suppliers.id, supplierTwo.supplierId));
    await expect(
      assignStoreSupplier(database, {
        tenantId: tenants.tenantA,
        storeConnectionId: storeA,
        supplierId: supplierTwo.supplierId,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("goes back to pending when its supplier is deleted", async () => {
    await supplierOne.cleanup();
    const [store] = await listStoreConnections(database, tenants.tenantA);
    expect(store?.supplierIds).toEqual([]);
  });
});

// Regression (security audit, 26/10/2026): the stores page takes a supplier id from the URL, and
// another seller's private catalog came back with that seller's organization name.
describe("suppliers a seller may see by id", () => {
  it("never returns another seller's private catalog, only public ones and its own", async () => {
    const catalogOfA = await ensureSellerCatalog(database, tenants.tenantA);
    const catalogOfB = await ensureSellerCatalog(database, tenants.tenantB);
    const publicSource = await createTestSupplierProduct(database, {
      sku: `SS3-${tenants.tenantA}`,
      title: "Produto público",
      costCents: 1000,
      suggestedPriceCents: 2000,
    });
    const ids = [catalogOfA.id, catalogOfB.id, publicSource.supplierId];

    const seenByA = await findStoreSuppliersVisibleTo(database, tenants.tenantA, ids);

    expect(seenByA.map((supplier) => supplier.id).toSorted()).toEqual(
      [catalogOfA.id, publicSource.supplierId].toSorted(),
    );
    await publicSource.cleanup();
  });

  it("still finds another seller's private catalog for the team's screens", async () => {
    const catalogOfB = await ensureSellerCatalog(database, tenants.tenantB);

    const found = await findStoreSuppliers(database, [catalogOfB.id]);

    expect(found.map((supplier) => supplier.id)).toEqual([catalogOfB.id]);
  });
});
