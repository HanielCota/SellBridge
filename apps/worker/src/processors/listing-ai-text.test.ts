import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  completeListingAiDraft,
  failListingAiDraft,
  findListingAiDraftJob,
  getTargetForPublishing,
  type ListingAiDraftFailure,
  markTargetPublished,
} from "@sellbridge/database/repositories";
import { PUBLISH_COVER_RETRY_AFTER_IN_MS } from "@sellbridge/shared/listing-ai";
import { UnrecoverableError } from "bullmq";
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
  AI_TEXT_HELD_REASON,
  AI_TEXT_WAITING_REASON,
  type AiTextDependencies,
  holdUntilAiText,
} from "./listing-ai-text.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;
const SUPPLIER_TITLE = "Kit 10 Panos de Prato Algodão Feminino Floral 40x60cm";
const SUPPLIER_DESCRIPTION = "Descrição do produto de teste";
const AI_TITLE = "Jogo com 10 Panos de Prato Floral Feminino Algodão 40x60cm";
const AI_DESCRIPTION = "Panos de prato de algodão, estampa floral, 40x60cm, dez unidades.";
const AI_GROUP_NAME = "Jogo de Panos de Prato Floral Feminino Algodão";
const cleanups: (() => Promise<void>)[] = [];
let tenantId = "";
let fixtureProductId = "";
let storeId = "";

beforeAll(async () => {
  const tenants = await createTestTenants(database, 1);
  const product = await createTestProduct(database, {
    sku: `TEXT-${randomUUID().slice(0, 8)}`,
    title: SUPPLIER_TITLE,
    stock: 5,
  });
  await database
    .update(schema.supplierProducts)
    .set({ description: SUPPLIER_DESCRIPTION })
    .where(eq(schema.supplierProducts.id, product.productId));
  tenantId = tenants.first;
  fixtureProductId = product.productId;
  storeId = (await createTestStore(environment, tenantId)).id;
  cleanups.push(tenants.cleanup, product.cleanup);
});

afterAll(async () => {
  for (const cleanup of cleanups) {
    await cleanup();
  }

  await database.$client.end();
});

async function newRow(title = SUPPLIER_TITLE) {
  const targetId = await createTestTarget(database, {
    tenantId,
    productId: fixtureProductId,
    storeId,
    title,
  });
  return getTargetForPublishing(database, tenantId, targetId);
}

async function listingText(listingId: string) {
  const [listing] = await database
    .select({ title: schema.listings.title, description: schema.listings.description })
    .from(schema.listings)
    .where(eq(schema.listings.id, listingId));
  return listing;
}

async function targetState(targetId: string) {
  const [target] = await database
    .select({
      status: schema.listingTargets.status,
      errorReason: schema.listingTargets.errorReason,
    })
    .from(schema.listingTargets)
    .where(eq(schema.listingTargets.id, targetId));
  return target;
}

function aiThatWrites() {
  return vi.fn<(draftId: string) => Promise<void>>(async (draftId) => {
    const draft = await findListingAiDraftJob(database, draftId);
    const groupName = draft?.photoPosition === 1;
    await completeListingAiDraft(
      database,
      draftId,
      draft?.kind === "title"
        ? { title: groupName ? AI_GROUP_NAME : AI_TITLE }
        : { description: AI_DESCRIPTION },
    );
  });
}

function aiThatFails(reason: ListingAiDraftFailure) {
  return vi.fn<AiTextDependencies["runDraft"]>(async (draftId) => {
    await failListingAiDraft(database, draftId, { reason });
  });
}

function dependenciesWith(
  runDraft: AiTextDependencies["runDraft"],
  now = () => new Date(),
): AiTextDependencies {
  return { database, runDraft, now, sleep: async () => undefined };
}

function later(inMs: number): () => Date {
  return () => new Date(Date.now() + inMs);
}

describe("holdUntilAiText", () => {
  it("publishes with the AI title and description instead of the supplier's", async () => {
    const row = await newRow();
    const runDraft = aiThatWrites();

    const hold = await holdUntilAiText(database, dependenciesWith(runDraft), [row], row);

    expect(hold).toBe(null);
    expect(await listingText(row.listing.id)).toEqual({
      title: AI_TITLE,
      description: AI_DESCRIPTION,
    });
    expect(runDraft).toHaveBeenCalledTimes(2);
  });

  it("keeps a title the reseller wrote and still rewrites the supplier's description", async () => {
    const row = await newRow("Meus panos de prato floridos");
    const runDraft = aiThatWrites();

    await holdUntilAiText(database, dependenciesWith(runDraft), [row], row);

    expect(await listingText(row.listing.id)).toEqual({
      title: "Meus panos de prato floridos",
      description: AI_DESCRIPTION,
    });
    expect(runDraft).toHaveBeenCalledTimes(1);
  });

  it("publishes as before where the AI keys are not set", async () => {
    const row = await newRow();

    const hold = await holdUntilAiText(database, undefined, [row], row);

    expect(hold).toBe(null);
    expect((await listingText(row.listing.id))?.title).toBe(SUPPLIER_TITLE);
  });

  it("writes a refused text again at once and publishes", async () => {
    const row = await newRow();
    const write = aiThatWrites();
    const runDraft = vi.fn<AiTextDependencies["runDraft"]>(async (draftId, attempt) => {
      if (attempt < 2) {
        await failListingAiDraft(database, draftId, { reason: "unsupported_claims" });
        return;
      }

      await write(draftId);
    });

    const outcome = await holdUntilAiText(database, dependenciesWith(runDraft), [row], row);

    expect(outcome).toBeNull();
    expect(await listingText(row.listing.id)).toEqual({
      title: AI_TITLE,
      description: AI_DESCRIPTION,
    });
  });

  it("stops with the supplier's text kept off the air after three refused texts", async () => {
    const row = await newRow();
    const runDraft = aiThatFails("unsupported_claims");

    const publication = holdUntilAiText(database, dependenciesWith(runDraft), [row], row);

    await expect(publication).rejects.toBeInstanceOf(UnrecoverableError);
    // Three tries for the title and three for the description.
    expect(runDraft).toHaveBeenCalledTimes(6);
    expect(await targetState(row.target.id)).toEqual({
      status: "error",
      errorReason: AI_TEXT_HELD_REASON,
    });
    expect((await listingText(row.listing.id))?.title).toBe(SUPPLIER_TITLE);
  });

  it("waits between tries while the AI is down and stops after three", async () => {
    const row = await newRow();
    const runDraft = aiThatFails("generation_failed");
    const retryLater = PUBLISH_COVER_RETRY_AFTER_IN_MS + 1_000;

    const first = await holdUntilAiText(database, dependenciesWith(runDraft), [row], row);
    const waiting = await targetState(row.target.id);
    await holdUntilAiText(database, dependenciesWith(runDraft, later(retryLater)), [row], row);
    const third = holdUntilAiText(
      database,
      dependenciesWith(runDraft, later(retryLater * 2)),
      [row],
      row,
    );

    expect(first).toBe("waiting_for_text");
    expect(waiting).toEqual({ status: "pending", errorReason: AI_TEXT_WAITING_REASON });
    await expect(third).rejects.toBeInstanceOf(UnrecoverableError);
    expect(runDraft.mock.calls.map(([, attempt]) => attempt)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(await targetState(row.target.id)).toEqual({
      status: "error",
      errorReason: AI_TEXT_HELD_REASON,
    });
    expect((await listingText(row.listing.id))?.title).toBe(SUPPLIER_TITLE);
  });

  it("waits out a lack of AI credit without giving up", async () => {
    const row = await newRow();
    const runDraft = aiThatFails("out_of_credit");
    const retryLater = PUBLISH_COVER_RETRY_AFTER_IN_MS + 1_000;

    const outcomes = [];
    for (const step of [0, 1, 2, 3]) {
      const now = later(retryLater * step);
      outcomes.push(await holdUntilAiText(database, dependenciesWith(runDraft, now), [row], row));
    }

    // Each pass asks again for the title and for the description.
    expect(outcomes).toEqual(Array.from({ length: 4 }, () => "waiting_for_text"));
    expect(runDraft).toHaveBeenCalledTimes(8);
  });
});

async function newGroup(name = "Panos de Prato Algodão Feminino Floral") {
  const first = await newRow();
  const second = await newRow();
  const [family] = await database
    .insert(schema.listingFamilies)
    .values({ tenantId, name })
    .returning({ id: schema.listingFamilies.id });

  if (family === undefined) {
    throw new Error("family not created");
  }

  for (const row of [first, second]) {
    await database
      .update(schema.listings)
      .set({ familyId: family.id })
      .where(eq(schema.listings.id, row.listing.id));
  }

  const rows = await Promise.all(
    [first, second].map((row) => getTargetForPublishing(database, tenantId, row.target.id)),
  );
  return { familyId: family.id, rows };
}

async function familyName(familyId: string) {
  const [family] = await database
    .select({ name: schema.listingFamilies.name })
    .from(schema.listingFamilies)
    .where(eq(schema.listingFamilies.id, familyId));
  return family?.name;
}

describe("holdUntilAiText on a colour/size group", () => {
  it("names the group once with the AI for all its products", async () => {
    const { familyId, rows } = await newGroup();
    const runDraft = aiThatWrites();
    const [holder] = rows;

    if (holder === undefined) {
      throw new Error("group without rows");
    }

    await holdUntilAiText(database, dependenciesWith(runDraft), rows, holder);

    // A title and a description per product, and one name for the whole group.
    expect(await familyName(familyId)).toBe(AI_GROUP_NAME);
    expect(runDraft).toHaveBeenCalledTimes(5);
  });

  it("generates independent names for two families sharing the naming product", async () => {
    const first = await newGroup("Panos Florais da Primeira Loja");
    const second = await newGroup("Panos de Algodão da Segunda Loja");
    const names = new Map([
      [first.familyId, "Panos de Prato Florais Premium"],
      [second.familyId, "Panos de Algodão para Cozinha"],
    ]);
    const productDraft = aiThatWrites();
    const groupDrafts: string[] = [];
    const runDraft = async (draftId: string) => {
      const draft = await findListingAiDraftJob(database, draftId);
      if (draft?.kind !== "title" || draft.photoPosition !== 1) {
        return productDraft(draftId);
      }
      const familyId = draft.familyId ?? first.familyId;
      const title = names.get(familyId);
      if (title === undefined) {
        throw new Error("unexpected family");
      }
      groupDrafts.push(familyId);
      await completeListingAiDraft(database, draftId, { title });
    };
    const dependencies = dependenciesWith(runDraft);

    for (const group of [first, second]) {
      const [holder] = group.rows;
      if (holder === undefined) {
        throw new Error("group without rows");
      }
      expect(await holdUntilAiText(database, dependencies, group.rows, holder)).toBeNull();
    }

    expect(groupDrafts).toEqual([first.familyId, second.familyId]);
    expect(await familyName(first.familyId)).toBe(names.get(first.familyId));
    expect(await familyName(second.familyId)).toBe(names.get(second.familyId));
  });

  it("keeps the group name once a product of it went out", async () => {
    const { familyId, rows } = await newGroup();
    const [published, holder] = rows;

    if (published === undefined || holder === undefined) {
      throw new Error("group without rows");
    }

    await markTargetPublished(database, published.target.id, {
      externalId: `MLB${randomUUID().slice(0, 8)}`,
      externalUrl: null,
    });
    await holdUntilAiText(database, dependenciesWith(aiThatWrites()), [holder], holder);

    expect(await familyName(familyId)).toBe("Panos de Prato Algodão Feminino Floral");
  });
});
