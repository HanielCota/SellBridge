import { randomUUID } from "node:crypto";
import { COVER_CHOICE_NEEDED_REASON } from "@sellbridge/shared/listing-ai";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listings, supplierProducts } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { resetListingErrorsForRetry } from "./listing-actions.ts";
import { putAiGalleryOnListing } from "./listing-ai-drafts.ts";
import { listOwnCoverLinks, putOwnCoverOnListing } from "./listing-own-cover.ts";
import {
  claimTargetForPublishing,
  createListingWithTargets,
  markTargetFailed,
} from "./listings.ts";
import { upsertStoreConnection } from "./stores.ts";

const SUPPLIER_PHOTOS = ["https://supplier.example/cover.jpg", "https://supplier.example/2.jpg"];
const OWN_COVER = "https://app.example.com/api/publicacao/foto-propria/tenant/mine.jpg";
const AI_COVER = "https://app.example.com/api/publicacao/fotos-ia/draft";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let storeId = "";
const productCleanups: (() => Promise<void>)[] = [];

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  const store = testStoreInput(tenants.tenantA, `own-cover-${tenants.tenantA}`);
  storeId = (await upsertStoreConnection(database, store)).id;
});

afterAll(async () => {
  await tenants.cleanup();
  for (const cleanup of productCleanups) {
    await cleanup();
  }
  await database.$client.end();
});

/** A listing of tenant A whose only store failed for `reason`. */
async function failedListing(reason: string, imageUrls: string[] | null = null) {
  const product = await createTestSupplierProduct(database, {
    sku: `OWN-${randomUUID().slice(0, 8)}`,
    title: "Produto com capa própria",
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
  productCleanups.push(product.cleanup);
  await database
    .update(supplierProducts)
    .set({ imageUrls: SUPPLIER_PHOTOS })
    .where(eq(supplierProducts.id, product.productId));
  const { listingId, targetIds } = await createListingWithTargets(
    database,
    tenants.tenantA,
    {
      supplierProductId: product.productId,
      title: "Produto com capa própria",
      description: "Descrição",
      priceCents: 2500,
      imageUrls,
    },
    [storeId],
  );
  for (const targetId of targetIds) {
    await claimTargetForPublishing(database, targetId);
    await markTargetFailed(database, targetId, reason, { final: true });
  }
  return { listingId, productId: product.productId, coverUrl: OWN_COVER };
}

async function galleryOf(listingId: string) {
  const [row] = await database
    .select({ imageUrls: listings.imageUrls })
    .from(listings)
    .where(eq(listings.id, listingId));
  return row?.imageUrls;
}

describe("putOwnCoverOnListing", () => {
  it("puts the reseller's photo first and keeps the supplier's other photos", async () => {
    const waiting = await failedListing(COVER_CHOICE_NEEDED_REASON);

    await putOwnCoverOnListing(database, tenants.tenantA, waiting);

    expect(await galleryOf(waiting.listingId)).toEqual([OWN_COVER, SUPPLIER_PHOTOS[1]]);
    const links = await listOwnCoverLinks(database, tenants.tenantA, "/foto-propria/tenant/");
    expect(links).toContain(OWN_COVER);
  });

  it("refuses a second click once the listing is on its way", async () => {
    const waiting = await failedListing(COVER_CHOICE_NEEDED_REASON);
    await putOwnCoverOnListing(database, tenants.tenantA, waiting);
    await resetListingErrorsForRetry(database, tenants.tenantA, [waiting.listingId], {
      billing: null,
    });

    const again = putOwnCoverOnListing(database, tenants.tenantA, {
      ...waiting,
      coverUrl: "https://app.example.com/another.jpg",
    });

    await expect(again).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await galleryOf(waiting.listingId)).toEqual([OWN_COVER, SUPPLIER_PHOTOS[1]]);
  });

  it("refuses a listing that failed for something else", async () => {
    const failed = await failedListing("A loja recusou o anúncio");

    await expect(putOwnCoverOnListing(database, tenants.tenantA, failed)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("refuses another reseller's listing", async () => {
    const waiting = await failedListing(COVER_CHOICE_NEEDED_REASON);

    await expect(putOwnCoverOnListing(database, tenants.tenantB, waiting)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await galleryOf(waiting.listingId)).toBeNull();
    expect(await listOwnCoverLinks(database, tenants.tenantB, "/foto-propria/")).toEqual([]);
  });
});

describe("putAiGalleryOnListing", () => {
  const supplierCover = SUPPLIER_PHOTOS[0] ?? "";
  const aiGallery = [AI_COVER, SUPPLIER_PHOTOS[1] ?? ""];

  it("replaces a gallery that still opens with the supplier's cover", async () => {
    const { listingId } = await failedListing(COVER_CHOICE_NEEDED_REASON, SUPPLIER_PHOTOS);

    await putAiGalleryOnListing(
      database,
      { tenantId: tenants.tenantA, listingId, supplierCover },
      aiGallery,
    );

    expect(await galleryOf(listingId)).toEqual(aiGallery);
  });

  it("never replaces the reseller's own cover", async () => {
    const own = [OWN_COVER, SUPPLIER_PHOTOS[1] ?? ""];
    const { listingId } = await failedListing(COVER_CHOICE_NEEDED_REASON, own);

    await putAiGalleryOnListing(
      database,
      { tenantId: tenants.tenantA, listingId, supplierCover },
      aiGallery,
    );

    expect(await galleryOf(listingId)).toEqual(own);
  });
});
