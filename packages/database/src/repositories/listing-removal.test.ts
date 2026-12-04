import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listings, listingTargets } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { removeListingOffMarketplace } from "./listing-removal.ts";
import { createListingWithTargets, storesListingProduct } from "./listings.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let catalog: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let tenantId = "";
let shopeeStoreId = "";
let otherStoreId = "";

type TargetStatus = (typeof listingTargets.$inferSelect)["status"];

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  tenantId = tenants.tenantA;
  shopeeStoreId = (
    await upsertStoreConnection(database, testStoreInput(tenantId, `shop-removal-${tenantId}`))
  ).id;
  otherStoreId = (
    await upsertStoreConnection(database, testStoreInput(tenantId, `shop-removal-2-${tenantId}`))
  ).id;
  catalog = await createTestSupplierProduct(database, {
    sku: "REMOVAL-1",
    title: "Bolsa de praia",
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

async function publication(statuses: readonly TargetStatus[]) {
  const stores = [shopeeStoreId, otherStoreId].slice(0, statuses.length);
  const created = await createListingWithTargets(
    database,
    tenantId,
    { supplierProductId: catalog.productId, title: "Bolsa", description: "", priceCents: 2790 },
    stores,
  );
  for (const [index, targetId] of created.targetIds.entries()) {
    await database
      .update(listingTargets)
      .set({ status: statuses[index] ?? "published", externalId: `MOCK-${targetId}` })
      .where(eq(listingTargets.id, targetId));
  }
  return created;
}

async function targetsLeft(targetIds: readonly string[]) {
  return database
    .select({ id: listingTargets.id, status: listingTargets.status })
    .from(listingTargets)
    .where(inArray(listingTargets.id, [...targetIds]));
}

async function cleanup(listingId: string) {
  await database.delete(listings).where(eq(listings.id, listingId));
}

describe("removing a publication that is off the marketplace", () => {
  it("frees the store so the product can be published there again", async () => {
    const { listingId, targetIds } = await publication(["error"]);

    const result = await removeListingOffMarketplace(database, tenantId, listingId);

    expect(result).toEqual({ removedTargets: 1, listingRemoved: true });
    expect(await targetsLeft(targetIds)).toEqual([]);
    expect(await storesListingProduct(database, tenantId, catalog.productId)).toEqual([]);
  });

  it("keeps the stores where the publication is still live", async () => {
    const { listingId, targetIds } = await publication(["error", "published"]);

    const result = await removeListingOffMarketplace(database, tenantId, listingId);

    expect(result).toEqual({ removedTargets: 1, listingRemoved: false });
    expect(await targetsLeft(targetIds)).toEqual([{ id: targetIds[1], status: "published" }]);
    await cleanup(listingId);
  });

  it("keeps a failed store whose item creation is in doubt, since the item may be live", async () => {
    const { listingId, targetIds } = await publication(["error", "error"]);
    await database
      .update(listingTargets)
      .set({ creationStartedAt: new Date() })
      .where(eq(listingTargets.id, targetIds[1] ?? ""));

    const result = await removeListingOffMarketplace(database, tenantId, listingId);

    expect(result).toEqual({ removedTargets: 1, listingRemoved: false });
    expect(await targetsLeft(targetIds)).toEqual([{ id: targetIds[1], status: "error" }]);
    await cleanup(listingId);
  });

  it("removes nothing while every store is live or paused", async () => {
    const { listingId, targetIds } = await publication(["published", "paused"]);

    const result = await removeListingOffMarketplace(database, tenantId, listingId);

    expect(result).toEqual({ removedTargets: 0, listingRemoved: false });
    expect(await targetsLeft(targetIds)).toHaveLength(2);
    await cleanup(listingId);
  });

  it("refuses a publication of another reseller and keeps it", async () => {
    const { listingId, targetIds } = await publication(["error"]);

    const removal = removeListingOffMarketplace(database, tenants.tenantB, listingId);

    await expect(removal).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await targetsLeft(targetIds)).toHaveLength(1);
    await cleanup(listingId);
  });
});
