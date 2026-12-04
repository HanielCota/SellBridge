import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  completeListingAiDraft,
  failListingAiDraft,
  getTargetForPublishing,
  reserveAutomaticListingAiDraft,
} from "@sellbridge/database/repositories";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTestProduct,
  createTestStore,
  createTestTarget,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { type CoverPublication, prepareAiCover } from "./listing-ai-cover.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;
const APP_URL = "https://app.example.com";
const SUPPLIER_PHOTOS = [
  "https://media.example.com/cover.png",
  "https://media.example.com/side.png",
];
const cleanups: (() => Promise<void>)[] = [];
let tenantId = "";
let fixtureProductId = "";
let storeId = "";

beforeAll(async () => {
  const tenants = await createTestTenants(database, 1);
  const product = await createTestProduct(database, {
    sku: `COVER-${randomUUID().slice(0, 8)}`,
    title: "Batom hidratante",
    stock: 5,
  });
  await database
    .update(schema.supplierProducts)
    .set({ imageUrls: SUPPLIER_PHOTOS })
    .where(eq(schema.supplierProducts.id, product.productId));
  tenantId = tenants.first;
  fixtureProductId = product.productId;
  storeId = (await createTestStore(environment, tenantId)).id;
  // Listings hold the product, so the tenant (and its listings) goes first.
  cleanups.push(tenants.cleanup, product.cleanup);
});

afterAll(async () => {
  for (const cleanup of cleanups) {
    await cleanup();
  }

  await database.$client.end();
});

async function newPublication(): Promise<CoverPublication> {
  const targetId = await createTestTarget(database, {
    tenantId,
    productId: fixtureProductId,
    storeId,
    title: "Batom hidratante",
  });
  const row = await getTargetForPublishing(database, tenantId, targetId);
  return {
    tenantId,
    listingId: row.listing.id,
    productId: row.product.id,
    listingImageUrls: row.listing.imageUrls,
    supplierImageUrls: row.product.imageUrls,
  };
}

async function listingGallery(listingId: string) {
  const [listing] = await database
    .select({ imageUrls: schema.listings.imageUrls })
    .from(schema.listings)
    .where(eq(schema.listings.id, listingId));
  return listing?.imageUrls;
}

function aiThatFinishes() {
  return vi.fn<(draftId: string) => Promise<void>>(async (draftId) => {
    await completeListingAiDraft(database, draftId, {
      image: Buffer.from([1]),
      imageMimeType: "image/png",
    });
  });
}

describe("prepareAiCover", () => {
  it("publishes with the AI cover and pays for it once", async () => {
    const publication = await newPublication();
    const runDraft = aiThatFinishes();
    const dependencies = { database, appUrl: APP_URL, runDraft };

    const first = await prepareAiCover(dependencies, publication);
    const again = await prepareAiCover(dependencies, publication);

    const gallery = await listingGallery(publication.listingId);
    expect([first, again]).toEqual(["ai_cover", "ai_cover"]);
    expect(runDraft).toHaveBeenCalledTimes(1);
    expect(gallery?.[0]).toMatch(/^https:\/\/app\.example\.com\/api\/publicacao\/fotos-ia\//);
    expect(gallery?.[1]).toBe(SUPPLIER_PHOTOS[1]);
  });

  it("keeps the gallery the reseller chose on the publish screen", async () => {
    const publication = { ...(await newPublication()), listingImageUrls: ["https://x.test/a.png"] };
    const runDraft = aiThatFinishes();

    const outcome = await prepareAiCover({ database, appUrl: APP_URL, runDraft }, publication);

    expect(outcome).toBe("chosen_by_reseller");
    expect(runDraft).not.toHaveBeenCalled();
  });

  it("publishes with the supplier cover when the AI fails", async () => {
    const publication = await newPublication();
    const runDraft = vi.fn<(draftId: string) => Promise<void>>(async (draftId) => {
      await failListingAiDraft(database, draftId, { reason: "not_configured" });
    });

    const outcome = await prepareAiCover({ database, appUrl: APP_URL, runDraft }, publication);

    expect(outcome).toBe("original");
    expect(await listingGallery(publication.listingId)).toBeNull();
  });

  it("waits for the cover the publish screen is still making instead of paying again", async () => {
    const publication = await newPublication();
    const running = await reserveAutomaticListingAiDraft(database, {
      tenantId,
      supplierProductId: publication.productId,
      kind: "photo",
      photoPosition: 0,
      model: "test-model",
      sourceImageUrl: SUPPLIER_PHOTOS[0] ?? null,
    });

    if (running.outcome !== "reserved") {
      throw new Error(`Expected a running cover, got ${running.outcome}`);
    }

    const runDraft = aiThatFinishes();
    const sleep = vi.fn<() => Promise<void>>(async () => {
      await completeListingAiDraft(database, running.id, {
        image: Buffer.from([1]),
        imageMimeType: "image/png",
      });
    });

    const outcome = await prepareAiCover(
      { database, appUrl: APP_URL, runDraft, sleep },
      publication,
    );

    expect(outcome).toBe("ai_cover");
    expect(runDraft).not.toHaveBeenCalled();
    expect(sleep).toHaveBeenCalledTimes(1);
  });
});
