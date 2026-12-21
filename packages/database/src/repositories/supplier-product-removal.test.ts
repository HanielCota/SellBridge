import { randomUUID } from "node:crypto";
import { hasErrorCode } from "@sellbridge/shared/errors";
import { EMPTY_PRODUCT_FISCAL } from "@sellbridge/shared/product-fiscal";
import type { CatalogListSearch } from "@sellbridge/shared/supplier-panel-catalog-schemas";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { supplierProducts, suppliers } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestTenants,
  publishTestProduct,
  type TestSeller,
  testStoreInput,
} from "../testing/fixtures.ts";
import {
  listAdminSupplierProducts,
  saveAdminSupplier,
  saveAdminSupplierProduct,
  setAdminSupplierProductActive,
  withoutRemovedSkus,
} from "./admin-suppliers.ts";
import { upsertStoreConnection } from "./stores.ts";
import { listSupplierPanelProducts } from "./supplier-panel-catalog.ts";
import {
  listRemovedSupplierProducts,
  removeSupplierProduct,
  restoreSupplierProduct,
} from "./supplier-product-removal.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let reseller: TestSeller;
const supplierIds: string[] = [];
const PAGE = { page: 1, pageSize: 25 };
const PANEL_LIST: CatalogListSearch = {
  status: "all",
  query: undefined,
  sort: "updatedAt",
  direction: "desc",
  fiscal: "all",
  ...PAGE,
};

async function newSupplier() {
  const supplier = await saveAdminSupplier(database, {
    name: `Remoção ${randomUUID()}`,
    niche: "Teste",
    description: "",
    state: "SP",
    city: "São Paulo",
    logoUrl: null,
    contactEmail: null,
    acceptWithinHours: 24,
    dispatchWithinHours: 48,
  });
  supplierIds.push(supplier.id);
  return supplier.id;
}

async function newProduct(supplierId: string) {
  const sku = `REM-${randomUUID().slice(0, 8)}`;
  const product = await saveAdminSupplierProduct(database, {
    supplierId,
    sku,
    title: `Produto ${sku}`,
    description: "Descrição",
    costCents: 1500,
    suggestedPriceCents: 3990,
    stock: 5,
    categoryId: null,
    imageUrls: [],
    mercadoLivreAttributes: { SELLER_PACKAGE_WEIGHT: "300" },
    fiscal: { ...EMPTY_PRODUCT_FISCAL, ncm: "61091000", origin: 0, unit: "UN" },
  });
  return product.id;
}

async function storedProduct(productId: string) {
  const [row] = await database
    .select({ active: supplierProducts.active, removedAt: supplierProducts.removedAt })
    .from(supplierProducts)
    .where(eq(supplierProducts.id, productId));
  return row;
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

async function listedIds(supplierId: string) {
  const [admin, panel] = await Promise.all([
    listAdminSupplierProducts(database, supplierId, undefined, PAGE),
    listSupplierPanelProducts(database, { ...PANEL_LIST, supplierId }),
  ]);
  return {
    admin: admin.items.map((item) => item.id),
    panel: panel.items.map((item) => item.id),
  };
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
  // Listings hold their products: the tenant (and its listings) goes first.
  await tenants.cleanup();
  await database.delete(suppliers).where(inArray(suppliers.id, supplierIds));
  await database.$client.end();
});

describe("removeSupplierProduct", () => {
  it("deletes for good a product nobody listed or sold", async () => {
    const supplierId = await newSupplier();
    const productId = await newProduct(supplierId);

    const result = await removeSupplierProduct(database, { supplierId, productId });

    expect(result).toEqual({ outcome: "deleted", pausedTargets: 0 });
    expect(await storedProduct(productId)).toBeUndefined();
  });

  it("hides a listed product from every list, off sale, and pauses its listing", async () => {
    const supplierId = await newSupplier();
    const productId = await newProduct(supplierId);
    await publishTestProduct(database, productId, [reseller]);

    const result = await removeSupplierProduct(database, { supplierId, productId });

    expect(result).toEqual({ outcome: "hidden", pausedTargets: 1 });
    expect(await storedProduct(productId)).toMatchObject({ active: false });
    expect((await storedProduct(productId))?.removedAt).toBeInstanceOf(Date);
    expect(await listedIds(supplierId)).toEqual({ admin: [], panel: [] });
    const removed = await listRemovedSupplierProducts(database, supplierId, PAGE);
    expect(removed.items.map((item) => item.id)).toEqual([productId]);
  });

  it("refuses to delete a product twice", async () => {
    const supplierId = await newSupplier();
    const productId = await newProduct(supplierId);
    await publishTestProduct(database, productId, [reseller]);
    await removeSupplierProduct(database, { supplierId, productId });

    const error = await errorOf(removeSupplierProduct(database, { supplierId, productId }));

    expect(hasErrorCode(error, "CONFLICT")).toBe(true);
  });

  it("treats another supplier's product as not found and keeps it", async () => {
    const owner = await newSupplier();
    const intruder = await newSupplier();
    const productId = await newProduct(owner);

    const error = await errorOf(
      removeSupplierProduct(database, { supplierId: intruder, productId }),
    );

    expect(hasErrorCode(error, "NOT_FOUND")).toBe(true);
    expect(await storedProduct(productId)).toMatchObject({ active: true, removedAt: null });
  });

  it("never switches a deleted product back on", async () => {
    const supplierId = await newSupplier();
    const productId = await newProduct(supplierId);
    await publishTestProduct(database, productId, [reseller]);
    await removeSupplierProduct(database, { supplierId, productId });

    const error = await errorOf(
      setAdminSupplierProductActive(database, { supplierId, productId, active: true }),
    );

    expect(hasErrorCode(error, "NOT_FOUND")).toBe(true);
    expect(await storedProduct(productId)).toMatchObject({ active: false });
  });
});

describe("restoreSupplierProduct", () => {
  it("returns the previous page after restoring the only product on the last page", async () => {
    const supplierId = await newSupplier();
    const first = { supplierId, productId: await newProduct(supplierId) };
    const last = { supplierId, productId: await newProduct(supplierId) };
    await publishTestProduct(database, first.productId, [reseller]);
    await publishTestProduct(database, last.productId, [reseller]);
    await removeSupplierProduct(database, last, new Date("2026-12-09T12:00:00Z"));
    await removeSupplierProduct(database, first, new Date("2026-12-10T12:00:00Z"));
    const pagination = { page: 2, pageSize: 1 };
    expect((await listRemovedSupplierProducts(database, supplierId, pagination)).items).toEqual([
      expect.objectContaining({ id: last.productId }),
    ]);

    await restoreSupplierProduct(database, last);

    expect(await listRemovedSupplierProducts(database, supplierId, pagination)).toMatchObject({
      page: 1,
      totalPages: 1,
      items: [expect.objectContaining({ id: first.productId })],
    });
  });

  it("brings a deleted product back to the lists, still off sale", async () => {
    const supplierId = await newSupplier();
    const productId = await newProduct(supplierId);
    await publishTestProduct(database, productId, [reseller]);
    await removeSupplierProduct(database, { supplierId, productId });

    await restoreSupplierProduct(database, { supplierId, productId });

    expect(await storedProduct(productId)).toEqual({ active: false, removedAt: null });
    expect((await listedIds(supplierId)).admin).toEqual([productId]);
  });

  it("refuses a product that was not deleted", async () => {
    const supplierId = await newSupplier();
    const productId = await newProduct(supplierId);

    const error = await errorOf(restoreSupplierProduct(database, { supplierId, productId }));

    expect(hasErrorCode(error, "NOT_FOUND")).toBe(true);
  });
});

function csvRow(line: number, sku: string) {
  return { line, product: { sku } };
}

describe("withoutRemovedSkus", () => {
  it("refuses a removed numeric SKU when the spreadsheet dropped the leading zeros", () => {
    const result = withoutRemovedSkus(
      [csvRow(2, "123")],
      [{ sku: "00123", removedAt: new Date("2026-12-09T12:00:00Z") }],
    );
    expect(result.kept).toEqual([]);
    expect(result.refused).toEqual([
      expect.objectContaining({ line: 2, reason: expect.stringContaining("00123") }),
    ]);
  });

  it("refuses the spreadsheet lines that name a deleted product", () => {
    const existing = [
      { sku: "KEEP", removedAt: null },
      { sku: "GONE", removedAt: new Date("2026-12-09T12:00:00Z") },
    ];

    const result = withoutRemovedSkus(
      [csvRow(2, "KEEP"), csvRow(3, "GONE"), csvRow(4, "NEW")],
      existing,
    );

    expect(result.kept.map((kept) => kept.line)).toEqual([2, 4]);
    expect(result.refused).toEqual([
      {
        line: 3,
        reason:
          'O código GONE é de um produto excluído. Tire esta linha da planilha ou restaure o produto em "Excluídos", no fim da lista de produtos.',
      },
    ]);
  });
});
