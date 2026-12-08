import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
} from "../testing/fixtures.ts";
import {
  completeListingAiDraft,
  failListingAiDraft,
  findListingAiDraftImage,
  findReadyListingAiPhotos,
  listListingAiDrafts,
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
