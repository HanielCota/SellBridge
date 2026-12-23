import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  completeListingAiDraft,
  failListingAiDraft,
  getTargetForPublishing,
  type ListingAiDraftFailure,
  reserveAutomaticListingAiDraft,
} from "@sellbridge/database/repositories";
import {
  PUBLISH_COVER_RETRY_AFTER_IN_MS,
  PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS,
} from "@sellbridge/shared/listing-ai";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTestProduct,
  createTestStore,
  createTestTarget,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import {
  aiCoverWhenConfigured,
  type CoverPublication,
  prepareAiCover,
} from "./listing-ai-cover.ts";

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
    coverTriesFrom: row.target.coverTriesFrom,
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

function aiThatFails(reason: ListingAiDraftFailure) {
  return vi.fn<(draftId: string) => Promise<void>>(async (draftId) => {
    await failListingAiDraft(database, draftId, { reason });
  });
}

/** The photo was paid for, then the product check hit a rate limit. */
function aiThatIsPaidAndRateLimited() {
  return vi.fn<(draftId: string) => Promise<void>>(async (draftId) => {
    await failListingAiDraft(database, draftId, {
      reason: "rate_limited",
      usage: { costUsdNanos: 26_820_000 },
    });
  });
}

function later(inMs: number): Date {
  return new Date(Date.now() + inMs);
}

describe("prepareAiCover", () => {
  it("publishes with the AI cover and pays for it once", async () => {
    const publication = await newPublication();
    const runDraft = aiThatFinishes();
    const dependencies = { database, appUrl: APP_URL, runDraft };

    const first = await prepareAiCover(dependencies, publication);
    const again = await prepareAiCover(dependencies, publication);

    const gallery = await listingGallery(publication.listingId);
    expect([first, again]).toEqual([{ kind: "ai_cover" }, { kind: "ai_cover" }]);
    expect(runDraft).toHaveBeenCalledTimes(1);
    expect(gallery?.[0]).toMatch(/^https:\/\/app\.example\.com\/api\/publicacao\/fotos-ia\//);
    expect(gallery?.[1]).toBe(SUPPLIER_PHOTOS[1]);
  });

  it("keeps the gallery the reseller chose on the publish screen", async () => {
    const publication = { ...(await newPublication()), listingImageUrls: ["https://x.test/a.png"] };
    const runDraft = aiThatFinishes();

    const outcome = await prepareAiCover({ database, appUrl: APP_URL, runDraft }, publication);

    expect(outcome).toEqual({ kind: "chosen_by_reseller" });
    expect(runDraft).not.toHaveBeenCalled();
  });

  it("makes the cover when the reseller's gallery still opens with the supplier's photo", async () => {
    const gallery = [SUPPLIER_PHOTOS[0] ?? "", "https://app.example.com/other-photo.png"];
    const publication = { ...(await newPublication()), listingImageUrls: gallery };
    await database
      .update(schema.listings)
      .set({ imageUrls: gallery })
      .where(eq(schema.listings.id, publication.listingId));

    const outcome = await prepareAiCover(
      { database, appUrl: APP_URL, runDraft: aiThatFinishes() },
      publication,
    );

    const saved = await listingGallery(publication.listingId);
    expect(outcome).toEqual({ kind: "ai_cover" });
    expect(saved?.[0]).toMatch(/^https:\/\/app\.example\.com\/api\/publicacao\/fotos-ia\//);
    expect(saved?.[1]).toBe(gallery[1]);
  });

  it("holds the publication instead of using the supplier cover when the AI fails", async () => {
    const publication = await newPublication();
    const runDraft = aiThatFails("out_of_credit");

    const outcome = await prepareAiCover({ database, appUrl: APP_URL, runDraft }, publication);

    expect(outcome).toEqual({ kind: "waiting", cause: "out_of_credit" });
    expect(await listingGallery(publication.listingId)).toBeNull();
  });

  it("tries the cover again on a later pass after an earlier run failed", async () => {
    const publication = await newPublication();
    const failing = aiThatFails("rate_limited");
    await prepareAiCover({ database, appUrl: APP_URL, runDraft: failing }, publication);
    const runDraft = aiThatFinishes();

    const outcome = await prepareAiCover(
      {
        database,
        appUrl: APP_URL,
        runDraft,
        now: () => later(PUBLISH_COVER_RETRY_AFTER_IN_MS + 1),
      },
      publication,
    );

    expect(outcome).toEqual({ kind: "ai_cover" });
    expect(runDraft).toHaveBeenCalledTimes(1);
    expect((await listingGallery(publication.listingId))?.[0]).toMatch(/fotos-ia/);
  });

  it("does not pay again while the last failure is recent", async () => {
    const publication = await newPublication();
    await prepareAiCover(
      { database, appUrl: APP_URL, runDraft: aiThatFails("out_of_credit") },
      publication,
    );
    const runDraft = aiThatFinishes();

    const outcome = await prepareAiCover({ database, appUrl: APP_URL, runDraft }, publication);

    expect(outcome).toEqual({ kind: "waiting", cause: "out_of_credit" });
    expect(runDraft).not.toHaveBeenCalled();
  });

  it("stops the publication after three tries without credit instead of holding it forever", async () => {
    const publication = await newPublication();
    const runDraft = aiThatFails("out_of_credit");
    const outcomes = [];

    for (const pass of [0, 1, 2]) {
      const now = () => later(pass * (PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS + 1));
      outcomes.push(
        await prepareAiCover({ database, appUrl: APP_URL, runDraft, now }, publication),
      );
    }

    expect(outcomes).toEqual([
      { kind: "waiting", cause: "out_of_credit" },
      { kind: "waiting", cause: "out_of_credit" },
      { kind: "held", cause: "out_of_credit" },
    ]);
    expect(runDraft).toHaveBeenCalledTimes(3);
  });

  it("stops the publication after the AI failed three times on the photo itself", async () => {
    const publication = await newPublication();
    const runDraft = aiThatFails("generation_failed");
    const outcomes = [];

    for (const pass of [0, 1, 2]) {
      const now = () => later(pass * (PUBLISH_COVER_RETRY_AFTER_IN_MS + 1));
      outcomes.push(
        await prepareAiCover({ database, appUrl: APP_URL, runDraft, now }, publication),
      );
    }

    expect(outcomes).toEqual([
      { kind: "waiting", cause: "generation_failed" },
      { kind: "waiting", cause: "generation_failed" },
      { kind: "held", cause: "generation_failed" },
    ]);
    expect(runDraft).toHaveBeenCalledTimes(3);
  });

  it("stops paying for new photos after three paid runs the rate limit cut short", async () => {
    const publication = await newPublication();
    const runDraft = aiThatIsPaidAndRateLimited();
    const outcomes = [];

    for (const pass of [0, 1, 2, 3]) {
      const now = () => later(pass * (PUBLISH_COVER_RETRY_AFTER_IN_MS + 1));
      outcomes.push(
        await prepareAiCover({ database, appUrl: APP_URL, runDraft, now }, publication),
      );
    }

    expect(outcomes.map(({ kind }) => kind)).toEqual(["waiting", "waiting", "held", "held"]);
    expect(runDraft).toHaveBeenCalledTimes(3);
  });

  it("gives fresh tries after the reseller asks to try again", async () => {
    const publication = await newPublication();
    const failing = aiThatFails("generation_failed");
    for (const pass of [0, 1, 2]) {
      const now = () => later(pass * (PUBLISH_COVER_RETRY_AFTER_IN_MS + 1));
      await prepareAiCover({ database, appUrl: APP_URL, runDraft: failing, now }, publication);
    }
    const runDraft = aiThatFinishes();
    const triedAgainAt = later(3 * (PUBLISH_COVER_RETRY_AFTER_IN_MS + 1));

    const outcome = await prepareAiCover(
      { database, appUrl: APP_URL, runDraft, now: () => triedAgainAt },
      { ...publication, coverTriesFrom: new Date(triedAgainAt.getTime() - 1) },
    );

    expect(outcome).toEqual({ kind: "ai_cover" });
    expect(runDraft).toHaveBeenCalledTimes(1);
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

    expect(outcome).toEqual({ kind: "ai_cover" });
    expect(runDraft).not.toHaveBeenCalled();
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  describe("aiCoverWhenConfigured", () => {
    it("leaves the cover step out where the AI keys are not set, so publications still go out", () => {
      const dependencies = { database, appUrl: APP_URL, runDraft: aiThatFinishes() };

      expect(aiCoverWhenConfigured(null, dependencies)).toBeUndefined();
      expect(
        aiCoverWhenConfigured({ deepSeekApiKey: "key", openAiApiKey: "key" }, dependencies),
      ).toBe(dependencies);
    });
  });
});
