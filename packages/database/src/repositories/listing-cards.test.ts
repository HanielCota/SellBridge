import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  listingFamilies,
  listings,
  listingTargets,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import { createTestDatabase, createTestTenants } from "../testing/fixtures.ts";
import { listListingCards, listListingOverview } from "./listing-overview.ts";
import { createListingWithTargets } from "./listings.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
const page = { page: 1, pageSize: 20 };
const COLORS = ["Preta", "Caramelo", "Vinho"] as const;
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let tenantId = "";
let supplierId = "";
let familyId = "";
let bagIds: string[] = [];
let plainId = "";

async function createProducts(amount: number): Promise<string[]> {
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: "Fornecedor bolsas", niche: "Teste", state: "ZZ", city: "X" })
    .returning();
  supplierId = supplier?.id ?? "";
  const rows = await database
    .insert(supplierProducts)
    .values(
      Array.from({ length: amount }, (_, index) => ({
        supplierId,
        sku: `BAG-${index}`,
        title: `Bolsa ${index}`,
        costCents: 1000,
        suggestedPriceCents: 2500,
        stock: index + 1,
      })),
    )
    .returning({ id: supplierProducts.id });
  return rows.map((row) => row.id);
}

async function publish(productId: string, storeId: string): Promise<string> {
  const created = await createListingWithTargets(
    database,
    tenantId,
    { supplierProductId: productId, title: "Bolsa", description: "", priceCents: 2500 },
    [storeId],
  );
  return created.listingId;
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  [tenantId = ""] = tenants.ids;
  const store = await upsertStoreConnection(database, {
    tenantId,
    marketplace: "mock",
    externalShopId: `cards-${tenantId}`,
    shopName: "Loja bolsas",
    accessTokenEnc: "enc-access",
    refreshTokenEnc: "enc-refresh",
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  const [plainProduct, ...bagProducts] = await createProducts(COLORS.length + 1);
  plainId = await publish(plainProduct ?? "", store.id);
  bagIds = [];
  for (const productId of bagProducts) {
    bagIds.push(await publish(productId, store.id));
  }
  const [family] = await database
    .insert(listingFamilies)
    .values({ tenantId, modelId: null, name: "Bolsa transversal" })
    .returning({ id: listingFamilies.id });
  familyId = family?.id ?? "";
  for (const [index, id] of bagIds.entries()) {
    await database
      .update(listings)
      .set({ familyId, variantColor: COLORS[index] ?? null })
      .where(eq(listings.id, id));
  }
});

afterAll(async () => {
  await tenants.cleanup();
  await database.delete(suppliers).where(eq(suppliers.id, supplierId));
  await database.$client.end();
});

describe("the reseller's listing cards", () => {
  it("counts a grouped publication once and returns all its colours together", async () => {
    const result = await listListingCards(database, tenantId, {}, page);

    expect(result.total).toBe(2);
    expect(result.statusCounts.all).toBe(2);
    const grouped = result.items.filter((row) => row.family?.id === familyId);
    expect(grouped.map((row) => row.variantColor)).toEqual([...COLORS]);
    expect(grouped.every((row) => row.family?.name === "Bolsa transversal")).toBe(true);
    expect(result.items.find((row) => row.listingId === plainId)?.family).toBeNull();
  });

  it("keeps the colours of a group on the same page", async () => {
    const first = await listListingCards(database, tenantId, {}, { page: 1, pageSize: 1 });
    const second = await listListingCards(database, tenantId, {}, { page: 2, pageSize: 1 });

    expect(first.totalPages).toBe(2);
    const pages = [first.items, second.items].map((items) => items.map((row) => row.listingId));
    const pageWithBags = pages.find((ids) => ids.includes(bagIds[0] ?? ""));
    expect(new Set(pageWithBags)).toEqual(new Set(bagIds));
  });

  it("shows the whole group when only one colour matches the filter", async () => {
    await database
      .update(listingTargets)
      .set({ status: "error", errorReason: "Recusado" })
      .where(eq(listingTargets.listingId, bagIds[0] ?? ""));

    const failed = await listListingCards(database, tenantId, { status: "error" }, page);

    expect(new Set(failed.items.map((row) => row.listingId))).toEqual(new Set(bagIds));
    expect(failed.total).toBe(1);
    expect(failed.statusCounts.error).toBe(1);
    await database
      .update(listingTargets)
      .set({ status: "pending", errorReason: null })
      .where(eq(listingTargets.listingId, bagIds[0] ?? ""));
  });

  it("ranks groups by best sellers without splitting a group", async () => {
    const result = await listListingCards(database, tenantId, { sort: "best_selling" }, page);

    expect(result.total).toBe(2);
    expect(result.items).toHaveLength(COLORS.length + 1);
  });

  it("leaves the public API one row per listing", async () => {
    const result = await listListingOverview(database, tenantId, {}, page);

    expect(result.total).toBe(COLORS.length + 1);
    const ids = result.items.map((row) => row.listingId);
    expect(ids.filter((id) => bagIds.includes(id))).toHaveLength(COLORS.length);
  });
});
