import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  testStoreInput,
} from "../testing/fixtures.ts";
import { SUPPLIER_STORE_CLOSED_MESSAGE } from "./catalog-closed-store.ts";
import { saveStarterSupplier } from "./region.ts";
import { addStoreSupplier, SUPPLIER_STORE_CLOSED_PICK_MESSAGE } from "./store-suppliers.ts";
import { upsertStoreConnection } from "./stores.ts";
import { setSupplierStoreOpen } from "./supplier-store-open.ts";
import {
  getDirectorySupplier,
  getSellableCatalogProduct,
  getSellableProducts,
  listCatalogProducts,
  listSellableCatalog,
} from "./suppliers.ts";

const database = createTestDatabase();
const cleanups: (() => Promise<void>)[] = [];
let tenantId = "";

beforeAll(async () => {
  const tenants = await createTestTenants(database, 1);
  cleanups.push(tenants.cleanup);
  const [id] = tenants.ids;
  if (id === undefined) {
    throw new Error("tenant não criado");
  }
  tenantId = id;
});

afterAll(async () => {
  for (const cleanup of cleanups) {
    await cleanup();
  }
  await database.$client.end();
});

async function newProduct() {
  const sku = `FECHADA-${randomUUID().slice(0, 8)}`;
  const catalog = await createTestSupplierProduct(database, {
    sku,
    title: `Produto ${sku}`,
    costCents: 1500,
    suggestedPriceCents: 3990,
    stock: 5,
  });
  cleanups.push(catalog.cleanup);
  return { ...catalog, sku };
}

async function catalogIds(sku: string): Promise<string[]> {
  const page = await listSellableCatalog(
    database,
    tenantId,
    { search: sku, sort: "title" },
    { page: 1, pageSize: 20 },
  );
  return page.items.map((item) => item.id);
}

describe("catalog while the supplier's store is closed", () => {
  const now = new Date("2026-12-07T15:00:00Z");

  it("hides the supplier's products from resellers and brings them back on reopening", async () => {
    const product = await newProduct();
    await setSupplierStoreOpen(database, { supplierId: product.supplierId, open: false, now });

    const closedList = await catalogIds(product.sku);
    const closedSupplierPage = await listCatalogProducts(
      database,
      product.supplierId,
      { sort: "title" },
      { page: 1, pageSize: 20 },
    );
    const closedPick = await getSellableProducts(database, tenantId, [product.productId]);

    expect(closedList).toEqual([]);
    expect(closedSupplierPage.total).toBe(0);
    expect(closedPick).toEqual([]);

    await setSupplierStoreOpen(database, { supplierId: product.supplierId, open: true, now });

    expect(await catalogIds(product.sku)).toEqual([product.productId]);
    expect(await getSellableProducts(database, tenantId, [product.productId])).toHaveLength(1);
  });

  it("tells the reseller the store is closed when the product or supplier is opened by address", async () => {
    const product = await newProduct();
    await setSupplierStoreOpen(database, { supplierId: product.supplierId, open: false, now });

    await expect(getSellableCatalogProduct(database, product.productId, tenantId)).rejects.toThrow(
      SUPPLIER_STORE_CLOSED_MESSAGE,
    );
    await expect(getDirectorySupplier(database, product.supplierId)).rejects.toThrow(
      SUPPLIER_STORE_CLOSED_MESSAGE,
    );
  });

  it("still finds the product to link an order received before the closing", async () => {
    const product = await newProduct();
    await setSupplierStoreOpen(database, { supplierId: product.supplierId, open: false, now });

    const linked = await getSellableProducts(database, tenantId, [product.productId], {
      includeClosedStores: true,
    });

    expect(linked.map((item) => item.id)).toEqual([product.productId]);
  });

  it("refuses picking a closed supplier anew but keeps the shops that already sell it", async () => {
    const sold = await newProduct();
    const fresh = await newProduct();
    const store = await upsertStoreConnection(
      database,
      testStoreInput(tenantId, `shop-closed-${randomUUID().slice(0, 8)}`),
    );
    const storeInput = { tenantId, storeConnectionId: store.id };
    await addStoreSupplier(database, { ...storeInput, supplierId: sold.supplierId });
    await saveStarterSupplier(database, tenantId, sold.supplierId);
    await setSupplierStoreOpen(database, { supplierId: sold.supplierId, open: false, now });
    await setSupplierStoreOpen(database, { supplierId: fresh.supplierId, open: false, now });

    await expect(
      addStoreSupplier(database, { ...storeInput, supplierId: fresh.supplierId }),
    ).rejects.toThrow(SUPPLIER_STORE_CLOSED_PICK_MESSAGE);
    await expect(saveStarterSupplier(database, tenantId, fresh.supplierId)).rejects.toThrow(
      SUPPLIER_STORE_CLOSED_PICK_MESSAGE,
    );
    await expect(
      addStoreSupplier(database, { ...storeInput, supplierId: sold.supplierId }),
    ).resolves.toBeUndefined();
    await expect(saveStarterSupplier(database, tenantId, sold.supplierId)).resolves.toBeUndefined();
  });
});
