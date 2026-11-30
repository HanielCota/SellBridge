import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  publishTestProduct,
  type TestSeller,
  testStoreInput,
} from "../testing/fixtures.ts";
import { findTargetsNeedingSync, markTargetSyncFailed } from "./listing-sync.ts";
import { upsertStoreConnection } from "./stores.ts";

const BLOCKED_REASON = "O marketplace bloqueou este anúncio.";
const HOUR_MILLISECONDS = 60 * 60 * 1000;

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
const cleanups: (() => Promise<void>)[] = [];
let seller: TestSeller;

/** A target published by the seller, so its stock differs from what was sent and it is queued. */
async function queuedTarget(): Promise<string> {
  const sku = `RS-${randomUUID().slice(0, 8)}`;
  const catalog = await createTestSupplierProduct(database, {
    sku,
    title: `Produto ${sku}`,
    costCents: 1500,
    suggestedPriceCents: 3990,
    stock: 5,
  });
  cleanups.push(catalog.cleanup);
  const targets = await publishTestProduct(database, catalog.productId, [seller]);
  const targetId = targets.get(seller.tenantId);
  if (targetId === undefined) {
    throw new Error("destino não criado");
  }
  return targetId;
}

/** Whether a run starting at `runStart` picks the target, with blocked items resting 6 hours. */
async function isQueued(targetId: string, runStart: Date): Promise<boolean> {
  const queue = await findTargetsNeedingSync(database, 100_000, undefined, {
    attemptedBefore: runStart,
    restingReasons: [BLOCKED_REASON],
    restingSince: new Date(runStart.getTime() - 6 * HOUR_MILLISECONDS),
  });
  return queue.some((target) => target.targetId === targetId);
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  const [tenantId] = tenants.ids;
  if (tenantId === undefined) {
    throw new Error("tenant não criado");
  }
  const store = await upsertStoreConnection(database, testStoreInput(tenantId, `shop-${tenantId}`));
  seller = { tenantId, storeId: store.id };
});

afterAll(async () => {
  await tenants.cleanup();
  for (const cleanup of cleanups) {
    await cleanup();
  }
  await database.$client.end();
});

describe("sync of a listing the marketplace blocked", () => {
  it("rests a blocked listing in the next run instead of sending it again", async () => {
    const targetId = await queuedTarget();
    await markTargetSyncFailed(database, targetId, BLOCKED_REASON);

    const nextRun = new Date(Date.now() + 15 * 60 * 1000);

    expect(await isQueued(targetId, nextRun)).toBe(false);
  });

  it("tries a blocked listing again once the rest is over", async () => {
    const targetId = await queuedTarget();
    await markTargetSyncFailed(database, targetId, BLOCKED_REASON);

    const laterRun = new Date(Date.now() + 7 * HOUR_MILLISECONDS);

    expect(await isQueued(targetId, laterRun)).toBe(true);
  });

  it("keeps retrying a listing that failed for another reason", async () => {
    const targetId = await queuedTarget();
    await markTargetSyncFailed(database, targetId, "A Shopee demorou para responder.");

    const nextRun = new Date(Date.now() + 15 * 60 * 1000);

    expect(await isQueued(targetId, nextRun)).toBe(true);
  });
});
