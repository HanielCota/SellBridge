import { and, eq } from "drizzle-orm";
import { schema } from "@sellbridge/database";
import { problemsLoggedBy } from "@sellbridge/shared/problem-capture-testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestProduct,
  createTestStore,
  createTestTarget,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import {
  failListingAiDraft,
  reserveAutomaticListingAiDraft,
} from "@sellbridge/database/repositories";
import { AI_COVER_WAITING_REASON, COVER_CHOICE_NEEDED_REASON } from "./listing-ai-cover.ts";
import {
  createPublishRecoveryProcessor,
  type RecoveryJob,
  STALLED_PUBLISHING_REASON,
} from "./publish-recovery.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
let storeId = "";

const HOUR = 60 * 60 * 1000;

async function createTargetIn(
  status: "pending" | "publishing",
  updatedAt: Date,
  title: string,
): Promise<string> {
  const targetId = await createTestTarget(database, {
    tenantId: tenants.first,
    productId: catalog.productId,
    storeId,
    title,
  });
  await database
    .update(schema.listingTargets)
    .set({ status, updatedAt })
    .where(eq(schema.listingTargets.id, targetId));
  return targetId;
}

async function targetStatus(targetId: string) {
  const row = await database.query.listingTargets.findFirst({
    where: eq(schema.listingTargets.id, targetId),
  });
  return row ? { status: row.status, errorReason: row.errorReason } : null;
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  catalog = await createTestProduct(database, { sku: "R-1", title: "Produto recovery", stock: 3 });
  storeId = (await createTestStore(environment, tenants.first, "connected")).id;
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

describe("publish-recovery processor", () => {
  it("re-queues pending targets whose job was lost and leaves fresh ones alone", async () => {
    const now = new Date();
    const lost = await createTargetIn("pending", new Date(now.getTime() - HOUR), "Perdido");
    const fresh = await createTargetIn("pending", now, "Recém-criado");
    const queued: RecoveryJob[] = [];
    const recover = createPublishRecoveryProcessor({
      database,
      enqueue: async (jobs) => {
        queued.push(...jobs);
      },
      now: () => now,
    });

    await recover();

    const queuedIds = queued.map((job) => job.data.listingTargetId);
    expect(queuedIds).toContain(lost);
    expect(queuedIds).not.toContain(fresh);
    const lostJob = queued.find((job) => job.data.listingTargetId === lost);
    expect(lostJob?.data).toEqual({ tenantId: tenants.first, listingTargetId: lost });
    expect(lostJob?.jobId).not.toContain(":");
    expect(await targetStatus(lost)).toMatchObject({ status: "pending" });
  });

  it("never re-queues a publication waiting for the reseller to ask for the AI cover again", async () => {
    const now = new Date();
    const stopped = await createTargetIn("pending", new Date(now.getTime() - HOUR), "Sem capa");
    await database
      .update(schema.listingTargets)
      .set({ status: "error", errorReason: COVER_CHOICE_NEEDED_REASON })
      .where(eq(schema.listingTargets.id, stopped));
    const queued: RecoveryJob[] = [];
    const recover = createPublishRecoveryProcessor({
      database,
      enqueue: async (jobs) => {
        queued.push(...jobs);
      },
      now: () => now,
    });

    await recover();

    expect(queued.map((job) => job.data.listingTargetId)).not.toContain(stopped);
    expect(await targetStatus(stopped)).toEqual({
      status: "error",
      errorReason: COVER_CHOICE_NEEDED_REASON,
    });
    // The credit notice below counts the publications waiting for their cover.
    await database.delete(schema.listingTargets).where(eq(schema.listingTargets.id, stopped));
  });

  it("turns publications stuck mid-call into errors with a listing.failed event", async () => {
    const now = new Date();
    const stuck = await createTargetIn("publishing", new Date(now.getTime() - HOUR), "Travado");
    const running = await createTargetIn("publishing", now, "Em andamento");
    const recover = createPublishRecoveryProcessor({
      database,
      enqueue: async () => {},
      now: () => now,
    });

    const result = await recover();

    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect(await targetStatus(stuck)).toEqual({
      status: "error",
      errorReason: STALLED_PUBLISHING_REASON,
    });
    expect(await targetStatus(running)).toMatchObject({ status: "publishing" });
    const events = await database
      .select({ data: schema.apiEvents.data })
      .from(schema.apiEvents)
      .where(
        and(
          eq(schema.apiEvents.tenantId, tenants.first),
          eq(schema.apiEvents.type, "listing.failed"),
        ),
      );
    expect(events.map((event) => event.data)).toContainEqual(
      expect.objectContaining({ listingTargetId: stuck, status: "error" }),
    );
  });

  it("tells support which publication was stuck, so its listing can be checked on the store", async () => {
    const now = new Date();
    const stuck = await createTargetIn("publishing", new Date(now.getTime() - HOUR), "Presa");
    const recover = createPublishRecoveryProcessor({
      database,
      enqueue: async () => {},
      now: () => now,
    });

    const problems = await problemsLoggedBy(recover);

    expect(problems).toContainEqual(
      expect.objectContaining({
        event: "listing.publication_stalled",
        area: "publishing",
        listingTargetId: stuck,
        message: STALLED_PUBLISHING_REASON,
      }),
    );
  });

  it("tells the team once how many publications the AI credit is holding", async () => {
    const now = new Date();
    const waiting = await createTargetIn("pending", now, "Esperando a capa");
    await database
      .update(schema.listingTargets)
      .set({ errorReason: AI_COVER_WAITING_REASON })
      .where(eq(schema.listingTargets.id, waiting));
    const cover = await reserveAutomaticListingAiDraft(database, {
      tenantId: tenants.first,
      supplierProductId: catalog.productId,
      kind: "photo",
      photoPosition: 0,
      model: "test-model",
      sourceImageUrl: "https://media.example.com/capa.png",
    });
    if (cover.outcome !== "reserved") {
      throw new Error(`Expected a cover run, got ${cover.outcome}`);
    }
    await failListingAiDraft(database, cover.id, { reason: "out_of_credit" });
    const recover = createPublishRecoveryProcessor({
      database,
      enqueue: async () => {},
      now: () => now,
    });

    const problems = await problemsLoggedBy(recover);

    const notices = problems.filter(
      ({ event }) => event === "listing_ai.listings_held_without_credit",
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]?.message).toMatch(/^IA sem crédito: 1 anúncio parado esperando/);
  });
});
