import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listingTargets, storeConnections, suppliers, tenantProfile } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  testStoreInput,
} from "../testing/fixtures.ts";
import { createListingWithTargets } from "./listings.ts";
import { listStoreCatalog } from "./store-catalog.ts";
import { addStoreSupplier, assignStoreSupplier } from "./store-suppliers.ts";
import { upsertStoreConnection } from "./stores.ts";
import { listStoresListingProducts } from "./suppliers.ts";

const database = createTestDatabase();
const PAGE = { page: 1, pageSize: 24 };
const FILTERS = { sort: "title" as const };
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let supplierX: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let supplierY: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let starter: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let paused: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let pausedStore = "";
let storeOne = "";
let storeTwo = "";
let orphanStore = "";
let foreignStore = "";
let sharedStore = "";

function tenant(index: number): string {
  const id = tenants.ids[index];
  if (id === undefined) throw new Error(`tenant ${index} não criado`);
  return id;
}

async function addStore(tenantId: string, shopId: string, supplierId: string | null) {
  const { id } = await upsertStoreConnection(database, testStoreInput(tenantId, shopId));
  if (supplierId !== null) {
    await assignStoreSupplier(database, { tenantId, storeConnectionId: id, supplierId });
  }
  return id;
}

function productIds(catalog: Awaited<ReturnType<typeof listStoreCatalog>>): string[] {
  return catalog.products.items.map((product) => product.id);
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 8);
  const suffix = tenant(0);
  supplierX = await createTestSupplierProduct(database, {
    sku: `SCX-${suffix}`,
    title: "Produto do fornecedor X",
    costCents: 1000,
    suggestedPriceCents: 2000,
  });
  supplierY = await createTestSupplierProduct(database, {
    sku: `SCY-${suffix}`,
    title: "Produto do fornecedor Y",
    costCents: 1000,
    suggestedPriceCents: 2000,
  });
  starter = await createTestSupplierProduct(database, {
    sku: `SCS-${suffix}`,
    title: "Produto do fornecedor inicial",
    costCents: 1000,
    suggestedPriceCents: 2000,
  });
  paused = await createTestSupplierProduct(database, {
    sku: `SCP-${suffix}`,
    title: "Produto do fornecedor pausado",
    costCents: 1000,
    suggestedPriceCents: 2000,
  });
  // Tenant 0: two stores (X then Y). Tenant 1: only a disconnected store. Tenant 2: nothing.
  // Tenant 3: a store without a supplier, and a starter supplier. Tenant 4: another account.
  storeOne = await addStore(tenant(0), `sc-one-${suffix}`, supplierX.supplierId);
  storeTwo = await addStore(tenant(0), `sc-two-${suffix}`, supplierY.supplierId);
  const gone = await addStore(tenant(1), `sc-gone-${suffix}`, supplierX.supplierId);
  await database
    .update(storeConnections)
    .set({ status: "disconnected" })
    .where(eq(storeConnections.id, gone));
  orphanStore = await addStore(tenant(3), `sc-orphan-${suffix}`, null);
  foreignStore = await addStore(tenant(4), `sc-foreign-${suffix}`, supplierY.supplierId);
  // Tenant 5: a store whose supplier the platform later deactivated. Tenant 6: no store, and
  // a starter supplier that is deactivated.
  pausedStore = await addStore(tenant(5), `sc-paused-${suffix}`, paused.supplierId);
  // Tenant 7: one store selling X, Y and the supplier the platform later deactivated.
  sharedStore = await addStore(tenant(7), `sc-shared-${suffix}`, supplierX.supplierId);
  for (const supplierId of [supplierY.supplierId, paused.supplierId]) {
    await addStoreSupplier(database, {
      tenantId: tenant(7),
      storeConnectionId: sharedStore,
      supplierId,
    });
  }
  await database.insert(tenantProfile).values([
    { tenantId: tenant(1), starterSupplierId: starter.supplierId },
    { tenantId: tenant(3), starterSupplierId: starter.supplierId },
    { tenantId: tenant(6), starterSupplierId: paused.supplierId },
  ]);
  await database
    .update(suppliers)
    .set({ active: false })
    .where(eq(suppliers.id, paused.supplierId));
});

afterAll(async () => {
  await tenants.cleanup();
  await supplierX.cleanup();
  await supplierY.cleanup();
  await starter.cleanup();
  await paused.cleanup();
  await database.$client.end();
});

// MVP function 1: the catalog follows the store and shows the suppliers it sells.
describe("store catalog", () => {
  it("shows only X in store 1 and only Y in store 2", async () => {
    const first = await listStoreCatalog(database, tenant(0), { filters: FILTERS }, PAGE);
    expect(first.scope).toEqual({
      kind: "store",
      storeId: storeOne,
      supplierIds: [supplierX.supplierId],
    });
    expect(productIds(first)).toEqual([supplierX.productId]);
    const second = await listStoreCatalog(
      database,
      tenant(0),
      { storeId: storeTwo, filters: FILTERS },
      PAGE,
    );
    expect(second.suppliers.map((supplier) => supplier.id)).toEqual([supplierY.supplierId]);
    expect(productIds(second)).toEqual([supplierY.productId]);
  });

  it("ignores another account's store id and reveals nothing of it", async () => {
    const catalog = await listStoreCatalog(
      database,
      tenant(0),
      { storeId: foreignStore, filters: FILTERS },
      PAGE,
    );
    expect(catalog.scope.storeId).toBe(storeOne);
    expect(catalog.stores.map((store) => store.id)).toEqual([storeOne, storeTwo]);
    expect(productIds(catalog)).toEqual([supplierX.productId]);
  });

  it("does not count a disconnected store and shows the starter supplier", async () => {
    const catalog = await listStoreCatalog(database, tenant(1), { filters: FILTERS }, PAGE);
    expect(catalog.stores).toEqual([]);
    expect(catalog.scope).toEqual({
      kind: "starter",
      storeId: null,
      supplierIds: [starter.supplierId],
    });
    expect(productIds(catalog)).toEqual([starter.productId]);
  });

  it("is empty with no store and no starter supplier", async () => {
    const catalog = await listStoreCatalog(database, tenant(2), { filters: FILTERS }, PAGE);
    expect(catalog.suppliers).toEqual([]);
    expect(catalog.products.total).toBe(0);
    expect(catalog.categories).toEqual([]);
  });

  it("keeps a store without a supplier empty, never the starter or another supplier", async () => {
    const catalog = await listStoreCatalog(
      database,
      tenant(3),
      { storeId: orphanStore, filters: FILTERS },
      PAGE,
    );
    expect(catalog.scope).toEqual({ kind: "store", storeId: orphanStore, supplierIds: [] });
    expect(catalog.suppliers).toEqual([]);
    expect(catalog.products.total).toBe(0);
    expect(catalog.products.items).toEqual([]);
  });

  it("searches only inside the store's supplier", async () => {
    const catalog = await listStoreCatalog(
      database,
      tenant(0),
      { storeId: storeOne, filters: { ...FILTERS, search: "fornecedor Y" } },
      PAGE,
    );
    expect(catalog.products.total).toBe(0);
  });
  // Review finding: a deactivated supplier is never shown as the catalog's supplier.
  it("says the store's supplier is paused instead of naming it as the catalog's", async () => {
    const catalog = await listStoreCatalog(
      database,
      tenant(5),
      { storeId: pausedStore, filters: FILTERS },
      PAGE,
    );
    expect(catalog.suppliers).toEqual([]);
    expect(catalog.pausedSuppliers.map((supplier) => supplier.id)).toEqual([paused.supplierId]);
    expect(catalog.products.total).toBe(0);
  });

  it("treats a deactivated starter supplier as no starter supplier", async () => {
    const catalog = await listStoreCatalog(database, tenant(6), { filters: FILTERS }, PAGE);
    expect(catalog.scope).toEqual({ kind: "starter", storeId: null, supplierIds: [] });
    expect(catalog.suppliers).toEqual([]);
    expect(catalog.products.total).toBe(0);
  });

  it("shows the products of every active supplier the store sells", async () => {
    const catalog = await listStoreCatalog(database, tenant(7), { filters: FILTERS }, PAGE);

    expect(catalog.suppliers.map((supplier) => supplier.id)).toEqual([
      supplierX.supplierId,
      supplierY.supplierId,
    ]);
    expect(catalog.pausedSuppliers.map((supplier) => supplier.id)).toEqual([paused.supplierId]);
    expect(catalog.supplierFilter).toBeNull();
    expect(productIds(catalog).toSorted()).toEqual(
      [supplierX.productId, supplierY.productId].toSorted(),
    );
  });

  it("shows only the supplier the reseller filtered by", async () => {
    const catalog = await listStoreCatalog(
      database,
      tenant(7),
      { supplierId: supplierY.supplierId, filters: FILTERS },
      PAGE,
    );

    expect(catalog.supplierFilter).toBe(supplierY.supplierId);
    expect(productIds(catalog)).toEqual([supplierY.productId]);
  });

  it("ignores a supplier filter the store does not sell", async () => {
    const catalog = await listStoreCatalog(
      database,
      tenant(7),
      { supplierId: starter.supplierId, filters: FILTERS },
      PAGE,
    );

    expect(catalog.supplierFilter).toBeNull();
    expect(productIds(catalog)).not.toContain(starter.productId);
    expect(catalog.products.total).toBe(2);
  });
});

// Decision of 02/12/2026: "published" is per store, so a product listed in store A still shows
// as unpublished, and selectable, while the reseller looks at store B.
describe("published products per store", () => {
  it("marks a product listed only in another store as unpublished in the store on screen", async () => {
    const own = await createTestTenants(database, 1);
    const [tenantId] = own.ids;
    if (tenantId === undefined) throw new Error("tenant não criado");
    try {
      const storeA = await addStore(tenantId, `sc-a-${tenantId}`, supplierX.supplierId);
      const storeB = await addStore(tenantId, `sc-b-${tenantId}`, supplierX.supplierId);
      await createListingWithTargets(
        database,
        tenantId,
        {
          supplierProductId: supplierX.productId,
          title: "Produto do fornecedor X",
          description: "Descrição do produto do fornecedor X para o anúncio.",
          priceCents: 2990,
        },
        [storeA],
      );
      const unpublishedOnly = { ...FILTERS, unpublishedOnly: true };

      const inStoreB = await listStoreCatalog(
        database,
        tenantId,
        { storeId: storeB, filters: unpublishedOnly },
        PAGE,
      );
      const inStoreA = await listStoreCatalog(
        database,
        tenantId,
        { storeId: storeA, filters: FILTERS },
        PAGE,
      );
      const hiddenInStoreA = await listStoreCatalog(
        database,
        tenantId,
        { storeId: storeA, filters: unpublishedOnly },
        PAGE,
      );
      const listedStores = await listStoresListingProducts(database, tenantId, [
        supplierX.productId,
      ]);

      expect(inStoreB.products.items.map((product) => [product.id, product.published])).toEqual([
        [supplierX.productId, false],
      ]);
      expect(inStoreA.products.items.map((product) => product.published)).toEqual([true]);
      expect(productIds(hiddenInStoreA)).toEqual([]);
      expect([...(listedStores.get(supplierX.productId) ?? [])]).toEqual([storeA]);
    } finally {
      await own.cleanup();
    }
  });

  it("tells a publication the marketplace refused apart from one on sale", async () => {
    const own = await createTestTenants(database, 1);
    const [tenantId] = own.ids;
    if (tenantId === undefined) throw new Error("tenant não criado");
    try {
      const storeA = await addStore(tenantId, `sc-r-${tenantId}`, supplierX.supplierId);
      await createListingWithTargets(
        database,
        tenantId,
        {
          supplierProductId: supplierX.productId,
          title: "Produto do fornecedor X",
          description: "Descrição do produto do fornecedor X para o anúncio.",
          priceCents: 2990,
        },
        [storeA],
      );
      const onItsWay = await listStoreCatalog(
        database,
        tenantId,
        { storeId: storeA, filters: FILTERS },
        PAGE,
      );
      await database
        .update(listingTargets)
        .set({ status: "error", errorReason: "Falta a unidade de medida do produto." })
        .where(eq(listingTargets.tenantId, tenantId));

      const refused = await listStoreCatalog(
        database,
        tenantId,
        { storeId: storeA, filters: FILTERS },
        PAGE,
      );

      expect(onItsWay.products.items.map((product) => product.publishRefused)).toEqual([false]);
      expect(
        refused.products.items.map((product) => [product.published, product.publishRefused]),
      ).toEqual([[true, true]]);
    } finally {
      await own.cleanup();
    }
  });
});
