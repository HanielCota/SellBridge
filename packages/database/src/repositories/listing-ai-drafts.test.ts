import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listingAiDrafts, listings } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
} from "../testing/fixtures.ts";
import {
  completeListingAiDraft,
  countCoversPaidOrAhead,
  failListingAiDraft,
  findListingAiDraftImage,
  findReadyListingAiPhotos,
  listCoverFingerprints,
  listListingAiDrafts,
  listOtherResellersTitles,
  reserveAutomaticListingAiDraft,
  reserveListingAiDraft,
} from "./listing-ai-drafts.ts";

const database = createTestDatabase();
const cleanups: (() => Promise<void>)[] = [];
let tenantA = "";
let tenantB = "";
let productId = "";

beforeAll(async () => {
  const tenants = await createTestTenantPair(database);
  const product = await createTestSupplierProduct(database, {
    sku: `AI-${randomUUID().slice(0, 8)}`,
    title: "Tênis de corrida",
    costCents: 5_000,
    suggestedPriceCents: 9_990,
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

function coverRequest(tenantId: string, photoPosition = 0) {
  return {
    tenantId,
    supplierProductId: productId,
    kind: "photo" as const,
    photoPosition,
    model: "test-image-model",
    sourceImageUrl: "https://media.example.com/cover.png",
  };
}

async function readyAttempt(tenantId: string, photoPosition = 0) {
  const reservation = await reserveListingAiDraft(database, coverRequest(tenantId, photoPosition));

  if (reservation.outcome !== "reserved") {
    throw new Error(`Expected a reserved attempt, got ${reservation.outcome}`);
  }

  await completeListingAiDraft(database, reservation.id, {
    image: Buffer.from([1, 2, 3]),
    imageMimeType: "image/png",
    costUsdNanos: 50_000_000,
  });
  return reservation;
}

describe("reserveListingAiDraft", () => {
  it("allows three attempts per photo and refuses the fourth", async () => {
    const attempts = [await readyAttempt(tenantA), await readyAttempt(tenantA)];
    attempts.push(await readyAttempt(tenantA));

    const fourth = await reserveListingAiDraft(database, coverRequest(tenantA));

    expect(attempts.map(({ attempt }) => attempt)).toEqual([1, 2, 3]);
    expect(fourth).toEqual({ outcome: "limit_reached" });
  });

  it("does not count a failed attempt", async () => {
    const first = await reserveListingAiDraft(database, coverRequest(tenantB, 1));

    if (first.outcome !== "reserved") {
      throw new Error("Expected a reserved attempt");
    }

    await failListingAiDraft(database, first.id, { reason: "generation_failed" });
    const retry = await reserveListingAiDraft(database, coverRequest(tenantB, 1));

    expect(retry).toMatchObject({ outcome: "reserved", attempt: 1 });
  });

  it("refuses a second request while one is still running", async () => {
    const running = await reserveListingAiDraft(database, coverRequest(tenantB, 2));

    const again = await reserveListingAiDraft(database, coverRequest(tenantB, 2));

    expect(running.outcome).toBe("reserved");
    expect(again).toEqual({ outcome: "already_running" });
  });

  it("counts each photo position on its own", async () => {
    const other = await reserveListingAiDraft(database, coverRequest(tenantA, 3));

    expect(other).toMatchObject({ outcome: "reserved", attempt: 1 });
  });
});

describe("title draft acceptance", () => {
  it("accepts only one of two simultaneous titles with the same words", async () => {
    const request = { ...coverRequest(tenantA), kind: "title" as const, sourceImageUrl: null };
    const [first, second] = await Promise.all([
      reserveListingAiDraft(database, request),
      reserveListingAiDraft(database, { ...request, tenantId: tenantB }),
    ]);
    if (first.outcome !== "reserved" || second.outcome !== "reserved") {
      throw new Error("Expected both title attempts to be reserved");
    }
    const outcomes = await Promise.all([
      completeListingAiDraft(database, first.id, { title: "Tenis para Corrida Leve" }),
      completeListingAiDraft(database, second.id, { title: "Corrida Leve Tenis para" }),
    ]);

    expect(outcomes.toSorted()).toEqual(["failed", "ready"]);
    const attempts = await Promise.all([
      listListingAiDrafts(database, tenantA, productId),
      listListingAiDrafts(database, tenantB, productId),
    ]);
    expect(
      attempts.flat().filter(({ kind, status }) => kind === "title" && status === "failed"),
    ).toEqual([expect.objectContaining({ failureReason: "unsupported_claims", title: null })]);
  });

  it("refuses only the words of the 50 newest titles, so a product never runs out of titles", async () => {
    const now = Date.now();
    const titles = Array.from({ length: 51 }, (_, index) => "Tenis de Corrida Linha " + index);
    await database.insert(listings).values(
      titles.map((title, index) => ({
        title,
        tenantId: tenantB,
        supplierProductId: productId,
        description: "Tenis leve para corredores",
        priceCents: 12_990,
        createdAt: new Date(now - (titles.length - index) * 60_000),
      })),
    );
    const [oldest] = titles;
    const newest = titles.at(-1);
    const request = { ...coverRequest(tenantA), kind: "title" as const, sourceImageUrl: null };
    const repeatingNewest = await reserveListingAiDraft(database, request);
    if (oldest === undefined || newest === undefined || repeatingNewest.outcome !== "reserved") {
      throw new Error("Expected titles and a reserved draft");
    }

    const sample = await listOtherResellersTitles(database, {
      tenantId: tenantA,
      supplierProductId: productId,
    });
    const newestOutcome = await completeListingAiDraft(database, repeatingNewest.id, {
      title: newest,
    });
    const repeatingOldest = await reserveListingAiDraft(database, request);
    if (repeatingOldest.outcome !== "reserved") {
      throw new Error("Expected a second reserved draft");
    }
    const oldestOutcome = await completeListingAiDraft(database, repeatingOldest.id, {
      title: oldest,
    });

    expect(sample).toHaveLength(50);
    expect(sample[0]).toBe(newest);
    expect(sample).not.toContain(oldest);
    expect(newestOutcome).toBe("failed");
    expect(oldestOutcome).toBe("ready");
  });
});

describe("drafts of another reseller", () => {
  it("never lend their photos to a gallery", async () => {
    const [ownPhoto] = await listListingAiDrafts(database, tenantA, productId);

    const borrowed = await findReadyListingAiPhotos(database, {
      tenantId: tenantB,
      productId,
      ids: ownPhoto === undefined ? [] : [ownPhoto.id],
    });

    expect(ownPhoto?.status).toBe("ready");
    expect(borrowed).toEqual([]);
  });
});

describe("findListingAiDraftImage", () => {
  it("serves only finished photos", async () => {
    const pending = await reserveListingAiDraft(database, coverRequest(tenantA, 4));
    const ready = await readyAttempt(tenantA, 5);

    const pendingImage = await findListingAiDraftImage(
      database,
      pending.outcome === "reserved" ? pending.id : randomUUID(),
    );

    expect(pendingImage).toBeUndefined();
    expect(await findListingAiDraftImage(database, ready.id)).toEqual({
      image: Buffer.from([1, 2, 3]),
      mimeType: "image/png",
    });
  });
});

describe("reserveAutomaticListingAiDraft", () => {
  it("runs once per photo and still leaves the three attempts", async () => {
    const automatic = await reserveAutomaticListingAiDraft(database, coverRequest(tenantB, 5));

    if (automatic.outcome !== "reserved") {
      throw new Error(`Expected the automatic run, got ${automatic.outcome}`);
    }

    await completeListingAiDraft(database, automatic.id, {
      image: Buffer.from([1]),
      imageMimeType: "image/png",
    });
    const again = await reserveAutomaticListingAiDraft(database, coverRequest(tenantB, 5));
    const manual = [
      await readyAttempt(tenantB, 5),
      await readyAttempt(tenantB, 5),
      await readyAttempt(tenantB, 5),
    ];

    expect(again).toEqual({ outcome: "already_started" });
    expect(manual.map(({ attempt }) => attempt)).toEqual([1, 2, 3]);
  });

  it("does not run again after its run failed", async () => {
    const automatic = await reserveAutomaticListingAiDraft(database, coverRequest(tenantB, 6));

    if (automatic.outcome !== "reserved") {
      throw new Error(`Expected the automatic run, got ${automatic.outcome}`);
    }

    await failListingAiDraft(database, automatic.id, { reason: "not_configured" });
    const again = await reserveAutomaticListingAiDraft(database, coverRequest(tenantB, 6));

    expect(again).toEqual({ outcome: "already_started" });
  });

  it("does not run on a photo the reseller already sent to the AI", async () => {
    await readyAttempt(tenantB, 7);

    const automatic = await reserveAutomaticListingAiDraft(database, coverRequest(tenantB, 7));

    expect(automatic).toEqual({ outcome: "already_started" });
  });

  it("keeps a manual attempt waiting while the automatic run is pending", async () => {
    await reserveAutomaticListingAiDraft(database, coverRequest(tenantB, 8));

    const manual = await reserveListingAiDraft(database, coverRequest(tenantB, 8));

    expect(manual).toEqual({ outcome: "already_running" });
  });
});

/** A new product whose covers were accepted for one reseller after the other. */
async function coverOfNewProduct(fingerprints: readonly string[]) {
  const product = await createTestSupplierProduct(database, {
    sku: `AI-${randomUUID().slice(0, 8)}`,
    title: "Caneca",
    costCents: 1_000,
    suggestedPriceCents: 2_990,
  });
  cleanups.push(product.cleanup);
  const owners = [tenantA, tenantB];

  for (const [index, coverFingerprint] of fingerprints.entries()) {
    const reservation = await reserveListingAiDraft(database, {
      ...coverRequest(owners[index % owners.length] ?? tenantA),
      supplierProductId: product.productId,
    });

    if (reservation.outcome !== "reserved") {
      throw new Error(`Expected a reserved attempt, got ${reservation.outcome}`);
    }

    await completeListingAiDraft(database, reservation.id, {
      image: Buffer.from([1]),
      imageMimeType: "image/png",
      coverFingerprint,
      costUsdNanos: 1,
    });
  }

  return product.productId;
}

/** Reserves one cover of a product of its own, so every reservation is accepted. */
async function reserveNewCover(): Promise<{ id: string; supplierProductId: string }> {
  const supplierProductId = await coverOfNewProduct([]);
  const reservation = await reserveListingAiDraft(database, {
    ...coverRequest(tenantB),
    supplierProductId,
  });

  if (reservation.outcome !== "reserved") {
    throw new Error(`Expected a reserved attempt, got ${reservation.outcome}`);
  }

  return { id: reservation.id, supplierProductId };
}

async function statusOfCoverStartedMinutesAgo(minutes: number) {
  const { id, supplierProductId } = await reserveNewCover();
  await database
    .update(listingAiDrafts)
    .set({ createdAt: new Date(Date.now() - minutes * 60_000) })
    .where(eq(listingAiDrafts.id, id));
  const [draft] = await listListingAiDrafts(database, tenantB, supplierProductId);
  return draft?.status;
}

describe("covers of every reseller of a product", () => {
  it("lists the fingerprints of all resellers, only for that product", async () => {
    const first = await coverOfNewProduct(["00000000000000aa", "00000000000000bb"]);
    await coverOfNewProduct(["00000000000000cc"]);

    const fingerprints = await listCoverFingerprints(database, first);

    expect(fingerprints.toSorted()).toEqual(["00000000000000aa", "00000000000000bb"]);
  });

  it("counts the paid covers and the ones reserved before, never the ones reserved after", async () => {
    const since = new Date(Date.now() - 60_000);
    const { id: first } = await reserveNewCover();
    const before = await countCoversPaidOrAhead(database, { draftId: first, since });
    await coverOfNewProduct(["00000000000000dd"]);
    const { id: second } = await reserveNewCover();

    expect(await countCoversPaidOrAhead(database, { draftId: first, since })).toBe(before + 1);
    expect(await countCoversPaidOrAhead(database, { draftId: second, since })).toBe(before + 2);
  });

  it("counts a cover that may have been paid, but not one refused before any payment", async () => {
    const since = new Date(Date.now() - 60_000);
    const { id: stopped } = await reserveNewCover();
    const { id: refused } = await reserveNewCover();
    const { id: next } = await reserveNewCover();
    const before = await countCoversPaidOrAhead(database, { draftId: next, since });

    await failListingAiDraft(database, stopped, { reason: "generation_failed" });
    await failListingAiDraft(database, refused, { reason: "rate_limited" });

    expect(await countCoversPaidOrAhead(database, { draftId: next, since })).toBe(before - 1);
  });
});

describe("listListingAiDrafts", () => {
  it("keeps a slow cover running past its nine minutes and frees one whose worker died", async () => {
    expect(await statusOfCoverStartedMinutesAgo(12)).toBe("pending");
    expect(await statusOfCoverStartedMinutesAgo(16)).toBe("failed");
  });
});
