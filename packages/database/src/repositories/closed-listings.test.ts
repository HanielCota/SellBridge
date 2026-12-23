import { randomUUID } from "node:crypto";
import { CLOSED_LISTING_REASON } from "@sellbridge/shared/listing-rules";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listings, listingTargets, storeConnections, supplierProducts } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  publishTestProduct,
  testStoreInput,
} from "../testing/fixtures.ts";
import { endReopenedTarget } from "./closed-listings.ts";
import { resetListingErrorsForRetry } from "./listing-actions.ts";
import { createListingFamilyWithListings } from "./listing-families.ts";
import {
  claimShopeeGroup,
  claimTargetForPublishing,
  createListingWithTargets,
  storesListingProduct,
} from "./listings.ts";
import { listStoreCatalog } from "./store-catalog.ts";
import { changeStoreSupplier, previewStoreSupplierChange } from "./store-suppliers.ts";
import { upsertStoreConnection } from "./stores.ts";
import { listStoresListingProducts } from "./suppliers.ts";

const database = createTestDatabase();
const catalogs: Awaited<ReturnType<typeof createTestSupplierProduct>>[] = [];
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let tenantId = "";

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  tenantId = tenants.ids[0] ?? "";
});

afterAll(async () => {
  await tenants.cleanup();
  for (const catalog of catalogs) {
    await catalog.cleanup();
  }
  await database.$client.end();
});

async function product() {
  const catalog = await createTestSupplierProduct(database, {
    sku: `CLOSED-${randomUUID().slice(0, 8)}`,
    title: "Caneca térmica",
    costCents: 1000,
    suggestedPriceCents: 2000,
    stock: 4,
  });
  catalogs.push(catalog);
  return catalog;
}

async function sibling(supplierId: string): Promise<string> {
  const [created] = await database
    .insert(supplierProducts)
    .values({
      supplierId,
      sku: `CLOSED-${randomUUID().slice(0, 8)}`,
      title: "Caneca térmica azul",
      costCents: 1000,
      suggestedPriceCents: 2000,
      stock: 4,
    })
    .returning({ id: supplierProducts.id });
  return created?.id ?? "";
}

async function store(supplierId: string, marketplace: "mock" | "shopee" = "mock") {
  const { id } = await upsertStoreConnection(database, {
    ...testStoreInput(tenantId, `closed-${randomUUID()}`),
    marketplace,
    supplierId,
  });
  return id;
}

function listingOf(supplierProductId: string) {
  return {
    supplierProductId,
    title: "Caneca térmica",
    description: "Caneca térmica de inox para café.",
    priceCents: 3990,
  };
}

async function close(targetIds: readonly string[]): Promise<void> {
  await database
    .update(listingTargets)
    .set({ status: "error", errorReason: CLOSED_LISTING_REASON, closedAt: new Date() })
    .where(inArray(listingTargets.id, [...targetIds]));
}

async function closedListing() {
  const catalog = await product();
  const storeId = await store(catalog.supplierId);
  const created = await createListingWithTargets(database, tenantId, listingOf(catalog.productId), [
    storeId,
  ]);
  await close(created.targetIds);
  return {
    ...catalog,
    storeId,
    listingId: created.listingId,
    targetId: created.targetIds[0] ?? "",
  };
}

async function rowOf(targetId: string) {
  const [row] = await database
    .select({
      status: listingTargets.status,
      errorReason: listingTargets.errorReason,
      closedAt: listingTargets.closedAt,
    })
    .from(listingTargets)
    .where(eq(listingTargets.id, targetId));
  return row;
}

/** What the catalog of one store says about the product: its button follows these two. */
async function catalogState(storeId: string, productId: string) {
  const catalog = await listStoreCatalog(
    database,
    tenantId,
    { storeId, filters: { inStockOnly: false, unpublishedOnly: false, sort: "newest" } },
    { page: 1, pageSize: 20 },
  );
  const found = catalog.products.items.find(({ id }) => id === productId);
  return { published: found?.published, publishRefused: found?.publishRefused };
}

const CLOSED_ROW = {
  status: "error",
  errorReason: CLOSED_LISTING_REASON,
  closedAt: expect.any(Date),
};

describe("a closed listing never goes back to the queue", () => {
  it("refuses the retry with the way to sell the product again", async () => {
    const { listingId, targetId } = await closedListing();

    await expect(
      resetListingErrorsForRetry(database, tenantId, [listingId], { billing: null }),
    ).rejects.toMatchObject({ code: "CONFLICT", message: CLOSED_LISTING_REASON });
    expect(await rowOf(targetId)).toEqual(CLOSED_ROW);
  });

  it("stays out of a bulk retry that takes the other failed listings", async () => {
    const closed = await closedListing();
    const other = await product();
    const failed = await createListingWithTargets(database, tenantId, listingOf(other.productId), [
      await store(other.supplierId),
    ]);
    await database
      .update(listingTargets)
      .set({ status: "error", errorReason: "A loja recusou o título." })
      .where(inArray(listingTargets.id, failed.targetIds));

    const retried = await resetListingErrorsForRetry(
      database,
      tenantId,
      [closed.listingId, failed.listingId],
      { billing: null },
    );

    expect(retried).toEqual(failed.targetIds);
    expect(await rowOf(closed.targetId)).toEqual(CLOSED_ROW);
  });

  it("is not claimed even when something left it pending, and ends again", async () => {
    const { targetId } = await closedListing();
    await database
      .update(listingTargets)
      .set({ status: "pending", errorReason: null })
      .where(eq(listingTargets.id, targetId));

    const claimed = await claimTargetForPublishing(database, targetId);
    await endReopenedTarget(database, { id: targetId, tenantId, shopeeGroupId: null });

    expect(claimed).toBe(false);
    expect(await rowOf(targetId)).toEqual(CLOSED_ROW);
  });

  it("is not claimed as a Shopee group", async () => {
    const { targetId } = await closedListing();
    const groupId = randomUUID();
    await database
      .update(listingTargets)
      .set({ status: "pending", shopeeGroupId: groupId })
      .where(eq(listingTargets.id, targetId));

    expect(await claimShopeeGroup(database, tenantId, groupId)).toBe(false);
  });

  it("stays closed when its store is connected again", async () => {
    const { storeId, targetId } = await closedListing();
    const [connection] = await database
      .update(storeConnections)
      .set({ status: "disconnected" })
      .where(eq(storeConnections.id, storeId))
      .returning({ externalShopId: storeConnections.externalShopId });

    const again = await upsertStoreConnection(
      database,
      testStoreInput(tenantId, connection?.externalShopId ?? ""),
    );

    expect(again.id).toBe(storeId);
    expect(await rowOf(targetId)).toEqual(CLOSED_ROW);
  });

  it("keeps its reason when the store changes supplier", async () => {
    const { storeId, targetId } = await closedListing();
    const next = await product();
    const change = { tenantId, storeConnectionId: storeId, supplierId: next.supplierId };

    expect(await previewStoreSupplierChange(database, change)).toMatchObject({ queuedStopped: 0 });
    await changeStoreSupplier(database, change);

    expect(await rowOf(targetId)).toEqual(CLOSED_ROW);
  });
});

describe("the product of a closed listing", () => {
  it("can be published again, and the new listing takes the closed one's place", async () => {
    const { productId, storeId, listingId } = await closedListing();
    expect(await storesListingProduct(database, tenantId, productId)).toEqual([]);

    const created = await createListingWithTargets(database, tenantId, listingOf(productId), [
      storeId,
    ]);

    const rows = await database
      .select({ id: listings.id })
      .from(listings)
      .where(and(eq(listings.tenantId, tenantId), eq(listings.supplierProductId, productId)));
    expect(rows).toEqual([{ id: created.listingId }]);
    expect(created.listingId).not.toBe(listingId);
    expect(await rowOf(created.targetIds[0] ?? "")).toEqual({
      status: "pending",
      errorReason: null,
      closedAt: null,
    });
  });

  it("keeps the live store of the listing when only the closed store is published again", async () => {
    const catalog = await product();
    const liveStore = await store(catalog.supplierId);
    const closedStore = await store(catalog.supplierId);
    const live = await publishTestProduct(database, catalog.productId, [
      { tenantId, storeId: liveStore },
    ]);
    const liveTarget = live.get(tenantId) ?? "";
    const [liveRow] = await database
      .select({ listingId: listingTargets.listingId })
      .from(listingTargets)
      .where(eq(listingTargets.id, liveTarget));
    const [closedTarget] = await database
      .insert(listingTargets)
      .values({
        tenantId,
        listingId: liveRow?.listingId ?? "",
        storeConnectionId: closedStore,
        idempotencyKey: randomUUID(),
      })
      .returning({ id: listingTargets.id });
    await close([closedTarget?.id ?? ""]);

    await createListingWithTargets(database, tenantId, listingOf(catalog.productId), [closedStore]);

    expect(await rowOf(liveTarget)).toMatchObject({ status: "published", closedAt: null });
    expect(await rowOf(closedTarget?.id ?? "")).toBeUndefined();
  });

  it("leaves a whole closed Shopee ad when one of its products is grouped again", async () => {
    const catalog = await product();
    const products = [
      catalog.productId,
      await sibling(catalog.supplierId),
      await sibling(catalog.supplierId),
    ];
    const shopee = await store(catalog.supplierId, "shopee");
    const family = (ids: readonly string[]) =>
      createListingFamilyWithListings(
        database,
        tenantId,
        { modelId: null, familyName: "Canecas", listings: ids.map(listingOf), billing: null },
        [shopee],
      );
    const old = await family(products);
    await close(old.targetIds);

    const created = await family(products.slice(0, 2));

    expect(created.skipped).toEqual([]);
    const left = await database
      .select({ id: listingTargets.id })
      .from(listingTargets)
      .where(eq(listingTargets.storeConnectionId, shopee));
    expect(left.map(({ id }) => id).toSorted()).toEqual(created.targetIds.toSorted());
  });

  it("shows in the catalog as ready to publish", async () => {
    const { productId, storeId } = await closedListing();

    const listed = await listStoresListingProducts(database, tenantId, [productId]);

    expect(await catalogState(storeId, productId)).toEqual({
      published: false,
      publishRefused: false,
    });
    expect(listed.get(productId)).toBeUndefined();
  });

  it("leaves an ordinary refused listing fixed on its own card, never published twice", async () => {
    const { productId, supplierId } = await product();
    const storeId = await store(supplierId);
    const refused = await createListingWithTargets(database, tenantId, listingOf(productId), [
      storeId,
    ]);
    await database
      .update(listingTargets)
      .set({ status: "error", errorReason: "A loja recusou o título." })
      .where(inArray(listingTargets.id, refused.targetIds));

    expect(await catalogState(storeId, productId)).toEqual({
      published: true,
      publishRefused: true,
    });
    await expect(
      createListingWithTargets(database, tenantId, listingOf(productId), [storeId]),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("is free only in the store where it was closed while it is live in another", async () => {
    const { productId, supplierId } = await product();
    const liveStore = await store(supplierId);
    const closedStore = await store(supplierId);
    await publishTestProduct(database, productId, [{ tenantId, storeId: liveStore }]);
    const closed = await createListingWithTargets(database, tenantId, listingOf(productId), [
      closedStore,
    ]);
    await close(closed.targetIds);

    expect(await catalogState(closedStore, productId)).toEqual({
      published: false,
      publishRefused: false,
    });
    expect(await catalogState(liveStore, productId)).toEqual({
      published: true,
      publishRefused: false,
    });
    await expect(
      createListingWithTargets(database, tenantId, listingOf(productId), [liveStore]),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
