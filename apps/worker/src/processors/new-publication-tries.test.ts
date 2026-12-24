import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  completeListingAiDraft,
  createListingFamilyWithListings,
  createListingWithTargets,
  findListingAiDraftJob,
  getTargetForPublishing,
  type ListingAiDraftFailure,
  type ListingAiDraftKind,
} from "@sellbridge/database/repositories";
import { PUBLISH_COVER_TRIES_WITHOUT_CREDIT } from "@sellbridge/shared/listing-ai";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  copyOfProduct,
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { prepareAiCover } from "./listing-ai-cover.ts";
import { holdUntilAiText } from "./listing-ai-text.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;
const APP_URL = "https://app.example.com";
const SUPPLIER_TITLE = "Bolsa de Mão Feminina Pequena";
const SUPPLIER_DESCRIPTION = "Bolsa de mão feminina com alça curta.";
const ONE_MINUTE_IN_MS = 60_000;
const cleanups: (() => Promise<void>)[] = [];
let tenantId = "";
let storeId = "";
let fixtureProductId = "";

beforeAll(async () => {
  const tenants = await createTestTenants(database, 1);
  tenantId = tenants.first;
  storeId = (await createTestStore(environment, tenantId)).id;
  const { productId, cleanup } = await createTestProduct(database, {
    sku: `TRIES-${randomUUID().slice(0, 8)}`,
    title: SUPPLIER_TITLE,
    stock: 5,
  });
  await database
    .update(schema.supplierProducts)
    .set({
      description: SUPPLIER_DESCRIPTION,
      imageUrls: ["https://media.example.com/bag.png"],
    })
    .where(eq(schema.supplierProducts.id, productId));
  fixtureProductId = productId;
  // Listings hold the product, so the tenant (and its listings) goes first.
  cleanups.push(tenants.cleanup, cleanup);
});

afterAll(async () => {
  for (const cleanup of cleanups) {
    await cleanup();
  }

  await database.$client.end();
});

function newProduct(): Promise<string> {
  return copyOfProduct(database, fixtureProductId);
}

/** Automatic tries an earlier publication of the product left behind. */
async function earlierFailures(
  productId: string,
  kind: ListingAiDraftKind,
  failure: { reason: ListingAiDraftFailure; times: number },
) {
  // Dated on purpose: written an instant before, it could share the publication's millisecond.
  const createdAt = new Date(Date.now() - ONE_MINUTE_IN_MS);
  await database.insert(schema.listingAiDrafts).values(
    Array.from({ length: failure.times }, () => ({
      tenantId,
      supplierProductId: productId,
      kind,
      photoPosition: 0,
      attempt: 0,
      status: "failed" as const,
      failureReason: failure.reason,
      model: "test",
      createdAt,
    })),
  );
}

function draftOf(productId: string) {
  return {
    supplierProductId: productId,
    title: SUPPLIER_TITLE,
    description: SUPPLIER_DESCRIPTION,
    priceCents: 4990,
  };
}

async function aiThatWrites(draftId: string) {
  const draft = await findListingAiDraftJob(database, draftId);

  if (draft?.kind === "photo") {
    await completeListingAiDraft(database, draftId, {
      image: Buffer.from([1]),
      imageMimeType: "image/png",
    });
    return;
  }

  const name = draft?.photoPosition === 1 ? "Modelo Bolsa Feminina" : "Bolsinha Feminina de Mão";
  await completeListingAiDraft(
    database,
    draftId,
    draft?.kind === "title" ? { title: name } : { description: "Bolsa feminina de alça curta." },
  );
}

const textDependencies = { database, runDraft: aiThatWrites, sleep: async () => undefined };

describe("a new publication of a product whose earlier ones failed", () => {
  it("writes the title and description again instead of stopping at once", async () => {
    const productId = await newProduct();
    await earlierFailures(productId, "title", { reason: "unsupported_claims", times: 3 });
    await earlierFailures(productId, "description", { reason: "unsupported_claims", times: 3 });
    const { targetIds } = await createListingWithTargets(database, tenantId, draftOf(productId), [
      storeId,
    ]);
    const row = await getTargetForPublishing(database, tenantId, targetIds[0] ?? "");

    const held = await holdUntilAiText(database, textDependencies, [row], row);

    expect(held).toBeNull();
  });

  it("writes the titles of every colour of a group again", async () => {
    const productIds = [await newProduct(), await newProduct(), await newProduct()];
    for (const productId of productIds) {
      await earlierFailures(productId, "title", { reason: "unsupported_claims", times: 3 });
    }
    const { targetIds } = await createListingFamilyWithListings(
      database,
      tenantId,
      {
        modelId: null,
        familyName: SUPPLIER_TITLE,
        billing: null,
        listings: productIds.map((productId, index) => ({
          ...draftOf(productId),
          color: ["Preto", "Bege", "Rosa"][index] ?? null,
          size: null,
        })),
      },
      [storeId],
    );

    const held = [];
    for (const targetId of targetIds) {
      const row = await getTargetForPublishing(database, tenantId, targetId);
      held.push(await holdUntilAiText(database, textDependencies, [row], row));
    }

    expect(held).toEqual([null, null, null]);
  });

  it("makes the cover again after earlier ones stopped for lack of credit", async () => {
    const productId = await newProduct();
    await earlierFailures(productId, "photo", {
      reason: "out_of_credit",
      times: PUBLISH_COVER_TRIES_WITHOUT_CREDIT,
    });
    const { targetIds } = await createListingWithTargets(database, tenantId, draftOf(productId), [
      storeId,
    ]);
    const { listing, product, target } = await getTargetForPublishing(
      database,
      tenantId,
      targetIds[0] ?? "",
    );

    const outcome = await prepareAiCover(
      { database, appUrl: APP_URL, runDraft: aiThatWrites },
      {
        tenantId,
        listingId: listing.id,
        productId,
        listingImageUrls: listing.imageUrls,
        supplierImageUrls: product.imageUrls,
        coverTriesFrom: target.coverTriesFrom,
      },
    );

    expect(outcome).toEqual({ kind: "ai_cover" });
  });
});
