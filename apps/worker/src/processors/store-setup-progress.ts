import type { Database } from "@sellbridge/database";
import type { Transaction } from "@sellbridge/database/client";
import {
  findAuthorizedSetupStore,
  findPartnerEndpointForSubject,
  findRunningAutomaticSetups,
  getStoreSetupTargets,
  insertPartnerDelivery,
  lockRunningAutomaticSetup,
  recordSetupProgressNotified,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";

const SETUPS_PER_RUN = 50;

export type ProductOutcome =
  | { productId: string; state: "queued" }
  | { productId: string; state: "published"; listingId: string | null; externalId: string | null }
  | { productId: string; state: "failed"; code: string };

export interface ProgressEvent {
  type: "setup.product_published" | "setup.product_failed" | "setup.completed" | "setup.failed";
  data: Record<string, unknown>;
}

/** Listing url on Shopee Brasil; the shop page while the item id is not known. */
function listingUrl(shopId: string | null, itemId: string | null): string | null {
  if (shopId === null) {
    return null;
  }
  if (itemId === null) {
    return `https://shopee.com.br/shop/${encodeURIComponent(shopId)}`;
  }
  return `https://shopee.com.br/product/${encodeURIComponent(shopId)}/${encodeURIComponent(itemId)}`;
}

/**
 * The partner events an automatic setup owes now: one per product that settled since the last
 * run, then the final one once nothing is queued. Pure, so the counting is tested alone.
 */
export function planSetupProgress(input: {
  setupId: string;
  outcomes: readonly ProductOutcome[];
  alreadyNotified: ReadonlySet<string>;
  skippedCount: number;
  shopId: string | null;
}): { events: ProgressEvent[]; notifiedIds: string[]; finished: boolean } {
  const { setupId, outcomes, alreadyNotified } = input;
  const total = outcomes.length;
  const published = outcomes.filter((outcome) => outcome.state === "published").length;
  const failed = outcomes.filter((outcome) => outcome.state === "failed").length;
  const events: ProgressEvent[] = [];
  const notifiedIds: string[] = [];
  for (const outcome of outcomes) {
    if (outcome.state === "queued" || alreadyNotified.has(outcome.productId)) {
      continue;
    }
    notifiedIds.push(outcome.productId);
    if (outcome.state === "published") {
      events.push({
        type: "setup.product_published",
        data: {
          setupId,
          productId: outcome.productId,
          listingId: outcome.listingId,
          listingUrl: listingUrl(input.shopId, outcome.externalId),
          published,
          total,
        },
      });
      continue;
    }
    events.push({
      type: "setup.product_failed",
      data: { setupId, productId: outcome.productId, code: outcome.code, published, failed, total },
    });
  }
  const finished = outcomes.every((outcome) => outcome.state !== "queued");
  if (finished && published > 0) {
    events.push({
      type: "setup.completed",
      data: {
        setupId,
        published,
        failed,
        skipped: input.skippedCount,
        shopUrl: listingUrl(input.shopId, null),
      },
    });
  }
  if (finished && published === 0) {
    events.push({
      type: "setup.failed",
      data: { setupId, code: "nothing_published", failed, skipped: input.skippedCount },
    });
  }
  return { events, notifiedIds, finished };
}

type Target = Awaited<ReturnType<typeof getStoreSetupTargets>>[number];

function outcomeOf(
  productId: string,
  publication: { listingIds: string[]; targetIds: string[] } | undefined,
  targets: ReadonlyMap<string, Target>,
): ProductOutcome {
  const found = publication?.targetIds.map((id) => targets.get(id)) ?? [];
  if (found.length === 0 || found.some((target) => target === undefined)) {
    return { productId, state: "failed", code: "error" };
  }
  const settled = found.filter((target) => target !== undefined);
  if (settled.some((target) => target.status === "error")) {
    return { productId, state: "failed", code: "marketplace_rejected" };
  }
  if (settled.some((target) => target.status === "paused")) {
    return { productId, state: "failed", code: "error" };
  }
  if (settled.every((target) => target.publishedAt !== null || target.status === "published")) {
    return {
      productId,
      state: "published",
      listingId: publication?.listingIds[0] ?? null,
      externalId: settled[0]?.externalId ?? null,
    };
  }
  return { productId, state: "queued" };
}

async function trackSetup(transaction: Transaction, setupId: string): Promise<void> {
  const setup = await lockRunningAutomaticSetup(transaction, setupId);
  if (setup === null || setup.tenantId === null) {
    return;
  }
  const targets = new Map(
    (await getStoreSetupTargets(transaction, setup)).map((target) => [target.id, target]),
  );
  const publications = new Map(setup.publications?.map((item) => [item.productId, item]));
  const skipped = new Set(setup.skippedProductIds);
  const outcomes = setup.plan.products
    .filter(({ productId }) => !skipped.has(productId))
    .map(({ productId }) => outcomeOf(productId, publications.get(productId), targets));
  const store = await findAuthorizedSetupStore(transaction, setup);
  const progress = planSetupProgress({
    setupId: setup.id,
    outcomes,
    alreadyNotified: new Set(setup.notifiedProductIds),
    skippedCount: skipped.size,
    shopId: store?.externalShopId ?? null,
  });
  if (progress.events.length === 0) {
    return;
  }
  const endpoint = await findPartnerEndpointForSubject(
    transaction,
    setup.plan.subject,
    setup.keyId,
  );
  if (endpoint !== null) {
    for (const event of progress.events) {
      await insertPartnerDelivery(transaction, {
        endpointId: endpoint.id,
        type: event.type,
        subject: setup.plan.subject,
        organizationId: setup.tenantId,
        data: event.data,
      });
    }
  }
  await recordSetupProgressNotified(transaction, setup.id, {
    productIds: progress.notifiedIds,
    finishedAt: progress.finished ? new Date() : null,
  });
}

/** Turns the publication results of running automatic setups into partner events. */
export async function trackStoreSetupProgress(database: Database): Promise<void> {
  const running = await findRunningAutomaticSetups(database, SETUPS_PER_RUN);
  for (const setup of running) {
    try {
      await database.transaction(async (transaction) => trackSetup(transaction, setup.id));
    } catch (error) {
      logger.error("store_setup.progress_failed", { setupId: setup.id, error });
    }
  }
}
