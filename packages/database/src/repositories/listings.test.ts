import { randomUUID } from "node:crypto";
import { canEditListingTitle } from "@sellbridge/shared/listing-rules";
import { SHOPEE_BANNED_NOTICE } from "@sellbridge/shared/shopee-attributes";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { apiEvents, listingTargets } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import {
  countShopeeBannedListings,
  resetListingErrorsForRetry,
  updateUnpublishedListingTitle,
} from "./listing-actions.ts";
import { getListingOverview } from "./listing-overview.ts";
import { findTargetsNeedingSync, markTargetSynced, markTargetSyncFailed } from "./listing-sync.ts";
import {
  claimTargetForPublishing,
  createListingWithTargets,
  getTargetForPublishing,
  listListingTargets,
  markTargetFailed,
  markTargetListingEnded,
  markTargetPublished,
  setTargetCreationStarted,
} from "./listings.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let catalog: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let tenantA = "";
let tenantB = "";
let storeA = "";
let productId = "";
const productCleanups: (() => Promise<void>)[] = [];

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  ({ tenantA, tenantB } = tenants);
  storeA = (await upsertStoreConnection(database, testStoreInput(tenantA, `shop-a-${tenantA}`))).id;
  catalog = await createTestSupplierProduct(database, {
    sku: "ISO-1",
    title: "Produto isolamento",
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
  productId = catalog.productId;
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  for (const cleanup of productCleanups) {
    await cleanup();
  }
  await database.$client.end();
});

describe("listings are tenant-scoped", () => {
  it("lists only the tenant's publications and reports active ones", async () => {
    await createListingWithTargets(
      database,
      tenantA,
      {
        supplierProductId: productId,
        title: "Anúncio do tenant A",
        description: "Descrição",
        priceCents: 2500,
      },
      [storeA],
    );
    const ofA = await listListingTargets(database, tenantA, {}, { page: 1, pageSize: 10 });
    const ofB = await listListingTargets(database, tenantB, {}, { page: 1, pageSize: 10 });
    expect(ofA.items.map((item) => item.title)).toContain("Anúncio do tenant A");
    expect(ofA.hasActive).toBe(true);
    expect(ofB.items).toEqual([]);
    expect(ofB.hasActive).toBe(false);
  });

  it("requires at least one destination store", async () => {
    await expect(
      createListingWithTargets(
        database,
        tenantA,
        {
          supplierProductId: productId,
          title: "Sem lojas",
          description: "Descrição",
          priceCents: 2500,
        },
        [],
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

async function eventsOfTarget(listingTargetId: string) {
  return database
    .select({ type: apiEvents.type, data: apiEvents.data })
    .from(apiEvents)
    .where(
      and(
        eq(apiEvents.tenantId, tenantA),
        sql`${apiEvents.data} ->> 'listingTargetId' = ${listingTargetId}`,
      ),
    )
    .orderBy(apiEvents.sequence);
}

/** A fresh product per target: a store holds one listing per product. */
async function createTarget(title: string) {
  const product = await createTestSupplierProduct(database, {
    sku: `ISO-${randomUUID().slice(0, 8)}`,
    title,
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
  productCleanups.push(product.cleanup);
  const created = await createListingWithTargets(
    database,
    tenantA,
    { supplierProductId: product.productId, title, description: "Descrição", priceCents: 2500 },
    [storeA],
  );
  const [targetId] = created.targetIds;
  if (!targetId) {
    throw new Error("destino");
  }
  return { listingId: created.listingId, targetId };
}

async function targetState(listingTargetId: string) {
  const [row] = await database
    .select({
      status: listingTargets.status,
      externalId: listingTargets.externalId,
      errorReason: listingTargets.errorReason,
    })
    .from(listingTargets)
    .where(eq(listingTargets.id, listingTargetId));
  return row;
}

describe("correcting the title of a listing that never went live", () => {
  it("publishes the corrected title when the reseller retries", async () => {
    const { listingId, targetId } = await createTarget("BOLSA BAGUETE - ROSÊ");
    await claimTargetForPublishing(database, targetId);
    await markTargetFailed(database, targetId, "Categoria geral", { final: true });

    await updateUnpublishedListingTitle(database, tenantA, {
      listingId,
      title: "Bolsa feminina baguete pequena de ombro rosa",
    });
    await resetListingErrorsForRetry(database, tenantA, [listingId], { billing: null });

    const publishing = await getTargetForPublishing(database, tenantA, targetId);
    expect(publishing.listing.title).toBe("Bolsa feminina baguete pequena de ombro rosa");
    expect(publishing.target.status).toBe("pending");
  });

  it("marks when the reseller asked to try again, so the AI cover gets fresh tries", async () => {
    const { listingId, targetId } = await createTarget("Produto sem capa da IA");
    await claimTargetForPublishing(database, targetId);
    await markTargetFailed(database, targetId, "A IA não fez a capa", { final: true });
    const askedAt = new Date(Date.now() - 1000);

    await resetListingErrorsForRetry(database, tenantA, [listingId], { billing: null });

    const publishing = await getTargetForPublishing(database, tenantA, targetId);
    expect(publishing.target.coverTriesFrom?.getTime()).toBeGreaterThanOrEqual(askedAt.getTime());
  });

  it("keeps the title of a listing the marketplace already holds", async () => {
    const { listingId, targetId } = await createTarget("Anúncio já no ar");
    await claimTargetForPublishing(database, targetId);
    await markTargetPublished(database, targetId, { externalId: "SHOPEE-1", externalUrl: null });

    const change = updateUnpublishedListingTitle(database, tenantA, {
      listingId,
      title: "Outro título qualquer",
    });

    await expect(change).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("hides the title fix on the card when the marketplace holds the ad without a link", async () => {
    const { listingId, targetId } = await createTarget("Anúncio encerrado sem link");
    await claimTargetForPublishing(database, targetId);
    await markTargetPublished(database, targetId, { externalId: "ML-NO-LINK", externalUrl: null });
    await markTargetListingEnded(database, targetId, "Anúncio encerrado no marketplace");

    const row = await getListingOverview(database, tenantA, listingId);
    const change = updateUnpublishedListingTitle(database, tenantA, {
      listingId,
      title: "Outro título para o anúncio",
    });

    expect(row.stores[0]?.onMarketplace).toBe(true);
    expect(canEditListingTitle(row.stores)).toBe(false);
    await expect(change).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("does not let another tenant change the title", async () => {
    const { listingId, targetId } = await createTarget("Anúncio do tenant A recusado");
    await claimTargetForPublishing(database, targetId);
    await markTargetFailed(database, targetId, "Recusado", { final: true });

    const change = updateUnpublishedListingTitle(database, tenantB, {
      listingId,
      title: "Título do tenant B",
    });

    await expect(change).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("listing events", () => {
  it("records listing.published with the store and the public url", async () => {
    const { listingId, targetId } = await createTarget("Anúncio publicado");
    await markTargetPublished(database, targetId, {
      externalId: "EXT-EV",
      externalUrl: "https://loja.example/EXT-EV",
    });
    expect(await eventsOfTarget(targetId)).toEqual([
      {
        type: "listing.published",
        data: {
          listingId,
          listingTargetId: targetId,
          storeId: storeA,
          status: "published",
          externalUrl: "https://loja.example/EXT-EV",
          errorReason: null,
        },
      },
    ]);
  });

  it("records listing.failed only on the final failure", async () => {
    const { targetId } = await createTarget("Anúncio recusado");
    await markTargetFailed(database, targetId, "Instável", { final: false });
    expect(await eventsOfTarget(targetId)).toEqual([]);

    await markTargetFailed(database, targetId, "Categoria inválida", { final: true });
    const events = await eventsOfTarget(targetId);
    expect(events.map((event) => event.type)).toEqual(["listing.failed"]);
    expect(events[0]?.data).toMatchObject({ status: "error", errorReason: "Categoria inválida" });
  });

  it("ignores a late failure once the target is published", async () => {
    const { targetId } = await createTarget("Anúncio publicado antes da falha");
    await markTargetPublished(database, targetId, { externalId: "EXT-OK", externalUrl: null });
    await markTargetFailed(database, targetId, "Tempo esgotado", { final: true });

    expect(await targetState(targetId)).toEqual({
      status: "published",
      externalId: "EXT-OK",
      errorReason: null,
    });
    expect((await eventsOfTarget(targetId)).map((event) => event.type)).toEqual([
      "listing.published",
    ]);
  });

  it("does not let a second publish result replace the saved listing", async () => {
    const { targetId } = await createTarget("Anúncio publicado duas vezes");
    await markTargetPublished(database, targetId, { externalId: "EXT-FIRST", externalUrl: null });

    await expect(
      markTargetPublished(database, targetId, { externalId: "EXT-LATE", externalUrl: null }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await targetState(targetId)).toMatchObject({ externalId: "EXT-FIRST" });
  });

  it("saves a late success over the stalled sweeper's error", async () => {
    const { targetId } = await createTarget("Anúncio criado depois do timeout");
    await markTargetFailed(database, targetId, "Interrompida", { final: true });
    await markTargetPublished(database, targetId, { externalId: "EXT-LATE", externalUrl: null });

    expect(await targetState(targetId)).toEqual({
      status: "published",
      externalId: "EXT-LATE",
      errorReason: null,
    });
  });
});

async function claimedAttempts(listingTargetId: string): Promise<number> {
  expect(await claimTargetForPublishing(database, listingTargetId)).toBe(true);
  const [row] = await database
    .select({ attempts: listingTargets.attempts })
    .from(listingTargets)
    .where(eq(listingTargets.id, listingTargetId));
  if (row === undefined) {
    throw new Error("destino");
  }
  return row.attempts;
}

describe("publication claims", () => {
  it("lets only the current claim start the marketplace creation", async () => {
    const { targetId } = await createTarget("Anúncio reprocessado durante a publicação");
    const staleClaim = await claimedAttempts(targetId);
    // The stalled sweeper gives up on the slow run, then the reseller reprocesses the target.
    // Done on this target alone: the sweeper itself would end every run in the shared database.
    await database
      .update(listingTargets)
      .set({ status: "error", errorReason: "Interrompida" })
      .where(eq(listingTargets.id, targetId));
    await database
      .update(listingTargets)
      .set({ status: "pending", errorReason: null })
      .where(eq(listingTargets.id, targetId));
    const currentClaim = await claimedAttempts(targetId);

    await expect(
      setTargetCreationStarted(database, { listingTargetId: targetId, attempts: staleClaim }, true),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      setTargetCreationStarted(
        database,
        { listingTargetId: targetId, attempts: currentClaim },
        true,
      ),
    ).resolves.toBeUndefined();
  });
});

async function createPublishedTarget(title: string, externalId: string) {
  const { targetId } = await createTarget(title);
  await markTargetPublished(database, targetId, { externalId, externalUrl: null });
  return targetId;
}

/** Position of each target in the global sync queue (-1 when it is not queued). */
async function syncQueuePositions(targetIds: readonly string[]) {
  const queue = (await findTargetsNeedingSync(database, 10_000)).map((target) => target.targetId);
  return targetIds.map((targetId) => queue.indexOf(targetId));
}

describe("stock and price sync queue", () => {
  it("moves a target that failed to sync behind the ones never attempted", async () => {
    const failing = await createPublishedTarget("Anúncio apagado no marketplace", "EXT-GONE");
    const fresh = await createPublishedTarget("Anúncio novo", "EXT-NEW");
    await markTargetSyncFailed(database, failing, "Anúncio não encontrado");

    const [failingPosition, freshPosition] = await syncQueuePositions([failing, fresh]);
    expect(freshPosition).toBeGreaterThanOrEqual(0);
    expect(failingPosition).toBeGreaterThan(freshPosition ?? Number.POSITIVE_INFINITY);
  });

  it("serves the oldest failed attempt first and clears the error on success", async () => {
    const older = await createPublishedTarget("Falhou primeiro", "EXT-OLD");
    const newer = await createPublishedTarget("Falhou depois", "EXT-NEWER");
    // Fixed clock, a second apart: two failures in the same millisecond tie on syncAttemptedAt
    // and the queue falls back to the random id, which made this flaky on a fast CI runner.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-12T12:00:00Z"));
      await markTargetSyncFailed(database, older, "Tempo esgotado");
      vi.setSystemTime(new Date("2026-10-12T12:00:01Z"));
      await markTargetSyncFailed(database, newer, "Tempo esgotado");
    } finally {
      vi.useRealTimers();
    }

    const [olderPosition, newerPosition] = await syncQueuePositions([older, newer]);
    expect(olderPosition).toBeGreaterThanOrEqual(0);
    expect(newerPosition).toBeGreaterThan(olderPosition ?? Number.POSITIVE_INFINITY);

    await markTargetSynced(database, older, { stock: 0, priceCents: 2500 });
    const [row] = await database
      .select({ syncError: listingTargets.syncError, syncedAt: listingTargets.syncedAt })
      .from(listingTargets)
      .where(eq(listingTargets.id, older));
    expect(row?.syncError).toBeNull();
    expect(row?.syncedAt).not.toBeNull();
  });
});

async function bannedTarget(title: string, notice = SHOPEE_BANNED_NOTICE) {
  const created = await createTarget(title);
  await claimTargetForPublishing(database, created.targetId);
  await markTargetPublished(database, created.targetId, {
    externalId: "SHOPEE-BANNED",
    externalUrl: null,
  });
  await markTargetListingEnded(database, created.targetId, notice);
  return created;
}

describe("retrying a publication Shopee banned", () => {
  it("leaves the banned store out, so no copy of the banned item is published", async () => {
    const { listingId, targetId } = await bannedTarget("Anúncio banido pela Shopee");

    const retried = await resetListingErrorsForRetry(database, tenantA, [listingId], {
      billing: null,
    });

    expect(retried).toEqual([]);
    expect((await targetState(targetId))?.status).toBe("error");
  });

  it("leaves out a banned notice stored before the shorter text", async () => {
    const legacyNotice =
      "A Shopee bloqueou este anúncio e ele saiu do ar. O motivo está na Central do Vendedor da Shopee. Para vender o produto de novo, clique em Tentar de novo ou remova a publicação.";
    const { listingId } = await bannedTarget("Anúncio banido antes", legacyNotice);

    const leftOut = await countShopeeBannedListings(database, tenantA, [listingId]);
    const retried = await resetListingErrorsForRetry(database, tenantA, [listingId], {
      billing: null,
    });

    expect(leftOut).toBe(1);
    expect(retried).toEqual([]);
  });

  it("counts the banned listings a retry leaves out, and retries the others", async () => {
    const banned = await bannedTarget("Outro anúncio banido pela Shopee");
    const refused = await createTarget("Anúncio recusado por outro motivo");
    await claimTargetForPublishing(database, refused.targetId);
    await markTargetFailed(database, refused.targetId, "Categoria geral", { final: true });
    const chosen = [banned.listingId, refused.listingId];

    const leftOut = await countShopeeBannedListings(database, tenantA, chosen);
    const retried = await resetListingErrorsForRetry(database, tenantA, chosen, { billing: null });

    expect(leftOut).toBe(1);
    expect(retried).toEqual([refused.targetId]);
  });
});
