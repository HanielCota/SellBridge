import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listings } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
} from "../testing/fixtures.ts";
import {
  findShopeeProductCategory,
  saveListingShopeeCategory,
  saveShopeeProductCategory,
} from "./shopee-product-categories.ts";

const database = createTestDatabase();
const cleanups: (() => Promise<void>)[] = [];
let tenantA = "";
let tenantB = "";
let productId = "";

beforeAll(async () => {
  const tenants = await createTestTenantPair(database);
  const product = await createTestSupplierProduct(database, {
    sku: `SPC-${randomUUID().slice(0, 8)}`,
    title: "Luminária de mesa",
    costCents: 3_000,
    suggestedPriceCents: 6_990,
  });
  tenantA = tenants.tenantA;
  tenantB = tenants.tenantB;
  productId = product.productId;
  cleanups.push(tenants.cleanup, product.cleanup);
});

afterAll(async () => {
  for (const cleanup of cleanups) {
    await cleanup();
  }
  await database.$client.end();
});

async function createListing(tenantId: string): Promise<string> {
  const [row] = await database
    .insert(listings)
    .values({
      tenantId,
      supplierProductId: productId,
      title: "Luminária de mesa",
      description: "",
      priceCents: 6_990,
    })
    .returning({ id: listings.id });
  if (row === undefined) {
    throw new Error("test listing was not created");
  }
  return row.id;
}

describe("Shopee product categories", () => {
  it("returns null for a product the reseller never picked a category for", async () => {
    expect(await findShopeeProductCategory(database, tenantA, randomUUID())).toBeNull();
  });

  it("keeps the latest pick, for that reseller only", async () => {
    await saveShopeeProductCategory(database, tenantA, {
      supplierProductId: productId,
      categoryId: 1,
    });

    await saveShopeeProductCategory(database, tenantA, {
      supplierProductId: productId,
      categoryId: 2,
    });

    expect(await findShopeeProductCategory(database, tenantA, productId)).toBe(2);
    expect(await findShopeeProductCategory(database, tenantB, productId)).toBeNull();
  });

  it("keeps the pick made on a refused publication for its product", async () => {
    const listingId = await createListing(tenantB);

    await saveListingShopeeCategory(database, tenantB, { listingId, categoryId: 100_021 });

    expect(await findShopeeProductCategory(database, tenantB, productId)).toBe(100_021);
  });

  it("refuses a pick on another reseller's publication", async () => {
    const listingId = await createListing(tenantA);

    const saving = saveListingShopeeCategory(database, tenantB, { listingId, categoryId: 5 });

    await expect(saving).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
