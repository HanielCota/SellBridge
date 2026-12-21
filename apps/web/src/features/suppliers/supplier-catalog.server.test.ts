import { supplierProducts } from "@sellbridge/database/schema";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
} from "@sellbridge/database/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadSupplierCatalog } from "./supplier-catalog.server";

vi.mock("@/lib/server/database", () => import("@/testing/real-database"));
vi.mock("@/lib/server/product-grid-switch", () => ({ productGridEnabled: () => true }));
// The payment fee comes from the supplier's Asaas account: outside this test, the cost as it is.
vi.mock("@/features/supplier-payments/reseller-price.server", () => ({
  resellerPricing: async () => (_supplierId: string, costCents: number) => costCents,
}));

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
const bagIds: string[] = [];

async function addBag(suffix: string, colour: string): Promise<string> {
  const [bag] = await database
    .insert(supplierProducts)
    .values({
      supplierId: supplier.supplierId,
      sku: `005-BOL-MAO-${colour}-${suffix}`,
      title: `BOLSA DE MAO - ${colour}`,
      costCents: 2985,
      suggestedPriceCents: 4190,
      stock: 10,
    })
    .returning({ id: supplierProducts.id });
  if (bag === undefined) throw new Error("bolsa não criada");
  return bag.id;
}

function supplierPage(tenantId: string, costRange: { minCost?: number; maxCost?: number } = {}) {
  return loadSupplierCatalog(tenantId, {
    supplierId: supplier.supplierId,
    sort: "title",
    page: 1,
    pageSize: 12,
    ...costRange,
  });
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  const suffix = tenants.ids[0] ?? "";
  supplier = await createTestSupplierProduct(database, {
    sku: `TIARA-${suffix}`,
    title: "Tiara bebê com laço",
    costCents: 994,
    suggestedPriceCents: 1590,
  });
  bagIds.push(
    await addBag(suffix, "BEGE"),
    await addBag(suffix, "PRETO"),
    await addBag(suffix, "ROSÊ"),
  );
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
});

describe("loadSupplierCatalog", () => {
  it("shows the loose colours of one model as one card, like the catalog", async () => {
    const page = await supplierPage(tenants.ids[0] ?? "");

    expect(page.products.total).toBe(2);
    const bag = page.products.items.find((item) => item.looseGroup != null);
    expect(bag?.looseGroup?.productIds.toSorted()).toEqual(bagIds.toSorted());
    expect(bag?.looseGroup?.stock).toBe(30);
  });

  it("keeps only the cards whose cost is inside the chosen range", async () => {
    const page = await supplierPage(tenants.ids[0] ?? "", { minCost: 2000, maxCost: 3000 });

    expect(page.products.total).toBe(1);
    expect(page.products.items[0]?.looseGroup?.productIds.toSorted()).toEqual(bagIds.toSorted());
  });
});
