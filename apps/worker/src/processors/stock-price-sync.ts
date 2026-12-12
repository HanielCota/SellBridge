import type { Database } from "@sellbridge/database";
import {
  findTargetsNeedingSync,
  markTargetSyncFailed,
  type SyncFailureRest,
  type TargetNeedingSync,
} from "@sellbridge/database/repositories";
import {
  type ConnectorRegistry,
  isMarketplaceListingEndedError,
  SHOPEE_ITEM_BLOCKED_MESSAGE,
} from "@sellbridge/marketplaces";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { isAppError, userMessageOr } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { handleStoreAuthError, resolveStoreCredentials } from "../lib/store-access.ts";
import {
  DESCRIPTION_RUN_BUDGET_MILLISECONDS,
  resendPendingDescriptions,
} from "./description-resend.ts";
import { reconcilePublicationStock } from "./publication-stock.ts";

export interface StockPriceSyncDependencies {
  database: Database;
  connectors: ConnectorRegistry<"updateStockPrice" | "updateDescription">;
  cipher: TokenCipher;
  acquireRateLimit: (key: string) => Promise<void>;
  /** Sellable units never offered on marketplaces (STOCK_SAFETY_UNITS). */
  safetyUnits: number;
  /** Units Shopee listings show on top of the real ones (SHOPEE_SHOWCASE_UNITS). */
  showcaseUnits: number;
  /** How long one run may take; defaults to `SYNC_RUN_BUDGET_MILLISECONDS` (tests shorten it). */
  runBudgetMilliseconds?: number;
  /** Targets fetched per batch; defaults to `SYNC_BATCH_SIZE` (tests shrink it). */
  batchSize?: number;
  /** Aborted when the worker starts shutting down: the run ends before its next listing. */
  stopSignal?: AbortSignal;
}

export interface StockPriceSyncSummary {
  synced: number;
  failed: number;
}

const MISSING_CREDENTIALS_REASON = "A loja perdeu a conexão. Conecte a loja de novo em Lojas.";
const SYNC_FAILURE_REASON =
  "Não deu para atualizar o estoque e o preço no anúncio. Tente de novo; se continuar, fale com o suporte.";

/** "store_lost": the store has no usable credentials, so its other listings would fail too. */
type SyncOutcome = "synced" | "failed" | "store_lost";

/** The rest after the second permanent failure in a row; it doubles with each one after. */
const FIRST_BACKOFF_MILLISECONDS = 30 * 60 * 1000;
/** The longest rest: the seller's fix in the marketplace is still picked up the same day. */
const MAX_BACKOFF_MILLISECONDS = 6 * 60 * 60 * 1000;

/**
 * Only an error the marketplace marked as passing (timeout, 5xx, rate limit) is worth the next
 * run; any other one would fail the same way every 15 minutes (13,307 times in one day once).
 */
function isPassingFailure(error: unknown): boolean {
  return isAppError(error) && error.details.retryable === true;
}

/**
 * A passing failure that repeats this many runs in a row is not passing for that listing: on
 * 06/12/2026 Shopee answered "Update price failed, please try later." for 2 h, and each run
 * (scheduled or on demand) tried again and recorded one more problem, 33 in all.
 */
const PASSING_FAILURES_BEFORE_REST = 3;
/** Short and fixed, so the price or stock still reaches the marketplace soon after it recovers. */
const PASSING_FAILURE_REST_MILLISECONDS = 30 * 60 * 1000;

/**
 * The backoff after a failed sync; the count is of failures in a row of any kind. A first
 * permanent failure is tried again next run; from the second in a row the target rests 30 min,
 * 1 h, 2 h, 4 h, then 6 h at most. A passing failure is tried again the next two runs, then
 * rests 30 min each time, so a long marketplace hiccup no longer fails every run.
 */
export function syncFailureRest(
  previousPermanentFailures: number,
  error: unknown,
  runStartedAt: Date,
): SyncFailureRest {
  const permanentFailures = previousPermanentFailures + 1;
  if (isPassingFailure(error)) {
    const retryAfter =
      permanentFailures < PASSING_FAILURES_BEFORE_REST
        ? null
        : new Date(runStartedAt.getTime() + PASSING_FAILURE_REST_MILLISECONDS);
    return { permanentFailures, retryAfter };
  }
  if (permanentFailures < 2) {
    return { permanentFailures, retryAfter: null };
  }
  const restMilliseconds = Math.min(
    FIRST_BACKOFF_MILLISECONDS * 2 ** (permanentFailures - 2),
    MAX_BACKOFF_MILLISECONDS,
  );
  return { permanentFailures, retryAfter: new Date(runStartedAt.getTime() + restMilliseconds) };
}

/** Logs a failure as a problem once per streak; repeats in a row stay informational. */
function logSyncFailure(
  target: TargetNeedingSync,
  rest: SyncFailureRest | undefined,
  error: unknown,
): void {
  const permanentFailures = rest?.permanentFailures ?? target.permanentFailures;
  const fields = { listingTargetId: target.targetId, permanentFailures, error };
  const repeatsPermanent = permanentFailures > 1 && permanentFailures > target.permanentFailures;
  if (repeatsPermanent) {
    logger.info("listing.sync_still_failing", fields);
    return;
  }
  logger.warn("listing.sync_failed", fields);
}

async function syncOne(
  dependencies: StockPriceSyncDependencies,
  target: TargetNeedingSync,
  runStartedAt: Date,
): Promise<SyncOutcome> {
  try {
    const credentials = resolveStoreCredentials(dependencies.cipher, target.store);
    if (!credentials) {
      await markTargetSyncFailed(
        dependencies.database,
        target.targetId,
        MISSING_CREDENTIALS_REASON,
      );
      return "store_lost";
    }
    await reconcilePublicationStock(dependencies, {
      tenantId: target.tenantId,
      targetId: target.targetId,
    });
    return "synced";
  } catch (error) {
    // Already ended with its reason: the target left the sync, there is no attempt to record.
    if (isMarketplaceListingEndedError(error)) {
      return "failed";
    }
    const access = await handleStoreAuthError(dependencies.database, target.store, error);
    // A store-wide refusal (renewing or expired) says nothing about this listing: no backoff.
    const rest =
      access === "none"
        ? syncFailureRest(target.permanentFailures, error, runStartedAt)
        : undefined;
    logSyncFailure(target, rest, error);
    await markTargetSyncFailed(
      dependencies.database,
      target.targetId,
      userMessageOr(error, SYNC_FAILURE_REASON),
      rest,
    );
    // Renewing or expired, the store's other listings would be refused the same way this run.
    return access === "none" ? "failed" : "store_lost";
  }
}

/** Listings read per batch, oldest attempt first. */
const SYNC_BATCH_SIZE = 200;
/**
 * A run keeps taking batches while they come back full, so a CSV that touched thousands of
 * listings reaches the marketplaces in one run instead of 200 every 15 minutes. It stops at
 * this budget so it never overlaps the next scheduled run; listings that keep failing go to
 * the back of the queue and cannot hold it forever.
 */
const SYNC_RUN_BUDGET_MILLISECONDS = 4 * 60 * 1000;
/**
 * Stores synced at the same time (item 32.e): one slow or failing marketplace account no longer
 * holds every other seller's stock. Bounded by the database pool and the worker's memory.
 */
const STORES_IN_PARALLEL = 5;

/**
 * How long a listing the marketplace blocked rests before the next try. Before, it was tried every
 * 15 minutes and logged ~96 identical problems a day; this still notices the seller fixing it.
 */
const BLOCKED_ITEM_REST_MILLISECONDS = 6 * 60 * 60 * 1000;
const BLOCKED_ITEM_REASONS = [SHOPEE_ITEM_BLOCKED_MESSAGE];

type BatchSummary = StockPriceSyncSummary & { size: number };

function mustStop(dependencies: StockPriceSyncDependencies, deadline: number): boolean {
  return Date.now() >= deadline || dependencies.stopSignal?.aborted === true;
}

/**
 * One store's listings in order, so its rate limit paces them. The deadline is checked per
 * listing, not per batch: in a marketplace outage one listing takes ~90 s of retries. The rest
 * keep their old attempt time and come first next run.
 */
async function syncStoreTargets(
  dependencies: StockPriceSyncDependencies,
  targets: readonly TargetNeedingSync[],
  run: SyncRun,
): Promise<StockPriceSyncSummary> {
  const summary = { synced: 0, failed: 0 };
  for (const target of targets) {
    if (mustStop(dependencies, run.deadline)) {
      return summary;
    }
    const outcome = await syncOne(dependencies, target, run.startedAt);
    summary[outcome === "synced" ? "synced" : "failed"] += 1;
    if (outcome === "store_lost") {
      return summary;
    }
  }
  return summary;
}

function groupByStore(targets: readonly TargetNeedingSync[]): TargetNeedingSync[][] {
  const byStore = new Map<string, TargetNeedingSync[]>();
  for (const target of targets) {
    const storeTargets = byStore.get(target.store.id);
    if (storeTargets !== undefined) {
      storeTargets.push(target);
      continue;
    }
    byStore.set(target.store.id, [target]);
  }
  return [...byStore.values()];
}

/** Runs the stores through a fixed number of lanes, each taking the next waiting store. */
async function syncStoresInParallel(
  dependencies: StockPriceSyncDependencies,
  stores: readonly TargetNeedingSync[][],
  run: SyncRun,
): Promise<StockPriceSyncSummary> {
  const waiting = [...stores];
  const summary = { synced: 0, failed: 0 };
  const lane = async () => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const store = await syncStoreTargets(dependencies, next, run);
      summary.synced += store.synced;
      summary.failed += store.failed;
    }
  };
  const lanes = Math.min(STORES_IN_PARALLEL, stores.length);
  await Promise.all(Array.from({ length: lanes }, lane));
  return summary;
}

interface SyncRun {
  deadline: number;
  startedAt: Date;
  batchSize: number;
}

async function syncBatch(
  dependencies: StockPriceSyncDependencies,
  run: SyncRun,
): Promise<BatchSummary> {
  // A target that failed earlier in this run still differs by stock or price; without the
  // start-of-run cut every later batch fetched it again until the budget ran out.
  const targets = await findTargetsNeedingSync(
    dependencies.database,
    run.batchSize,
    { safetyUnits: dependencies.safetyUnits, showcaseUnits: dependencies.showcaseUnits },
    {
      attemptedBefore: run.startedAt,
      restingReasons: BLOCKED_ITEM_REASONS,
      restingSince: new Date(run.startedAt.getTime() - BLOCKED_ITEM_REST_MILLISECONDS),
    },
  );
  const summary = await syncStoresInParallel(dependencies, groupByStore(targets), run);
  return { ...summary, size: targets.length };
}

/** Pushes supplier stock and listing price changes to the marketplaces (all tenants). */
export function createStockPriceSyncProcessor(dependencies: StockPriceSyncDependencies) {
  return async function processStockPriceSync(): Promise<StockPriceSyncSummary> {
    const deadline =
      Date.now() + (dependencies.runBudgetMilliseconds ?? SYNC_RUN_BUDGET_MILLISECONDS);
    // The descriptions the marketplace refused (13.b) go first, in their own slice of the run.
    await resendPendingDescriptions(
      dependencies,
      Math.min(deadline, Date.now() + DESCRIPTION_RUN_BUDGET_MILLISECONDS),
    );
    const summary: StockPriceSyncSummary = { synced: 0, failed: 0 };
    const run: SyncRun = {
      deadline,
      startedAt: new Date(),
      batchSize: dependencies.batchSize ?? SYNC_BATCH_SIZE,
    };
    let batch = await syncBatch(dependencies, run);
    summary.synced += batch.synced;
    summary.failed += batch.failed;
    while (batch.size === run.batchSize) {
      if (mustStop(dependencies, deadline)) {
        break;
      }
      batch = await syncBatch(dependencies, run);
      summary.synced += batch.synced;
      summary.failed += batch.failed;
    }
    if (summary.synced + summary.failed > 0) {
      logger.info("listing.sync_run", { ...summary });
    }
    return summary;
  };
}
