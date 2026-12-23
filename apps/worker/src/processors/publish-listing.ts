import {
  claimTargetForPublishing,
  endReopenedTarget,
  getTargetForPublishing,
  markTargetFailed,
  markTargetPublished,
  setTargetCreationStarted,
  reserveMercadoLivreSizeChart,
  recordMercadoLivreSizeChart,
  releaseMercadoLivreSizeChart,
  type TargetForPublishing,
} from "@sellbridge/database/repositories";
import { type PublishedListing, type StoreCredentials } from "@sellbridge/marketplaces";
import { hasErrorCode } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { publishListingJobSchema } from "@sellbridge/shared/queues";
import { UnrecoverableError } from "bullmq";
import { handleStoreAuthError, storeRateKey } from "../lib/store-access.ts";
import type { JobContext } from "../lib/job-context.ts";
import { reconcilePublicationStock } from "./publication-stock.ts";
import {
  type PublishDependencies,
  type PublishOutcome,
  publishingCredentials,
  sellableRefusal,
  toPublishProductInput,
  publicationFailure,
} from "./publication-policy.ts";
import { holdUntilAiReady } from "./publication-preparation.ts";
import { createGroupPublisher } from "./publish-shopee-group.ts";

const DISCONNECTED_STORE_REASON =
  "A loja está desconectada. Conecte a loja de novo em Lojas e clique em Tentar de novo.";

async function loadTarget(dependencies: PublishDependencies, tenantId: string, targetId: string) {
  try {
    return await getTargetForPublishing(dependencies.database, tenantId, targetId);
  } catch (error) {
    if (hasErrorCode(error, "NOT_FOUND")) {
      throw new UnrecoverableError(`Publicação ${targetId} não encontrada para esta conta`);
    }
    throw error;
  }
}

async function failPermanently(
  dependencies: PublishDependencies,
  targetId: string,
  reason: string,
): Promise<never> {
  await markTargetFailed(dependencies.database, targetId, reason, { final: true });
  throw new UnrecoverableError(reason);
}

interface PublishAttempt {
  readonly dependencies: PublishDependencies;
  readonly job: JobContext;
  readonly tenantId: string;
  readonly listingTargetId: string;
  readonly row: TargetForPublishing;
  readonly credentials: StoreCredentials;
}

function parsePublishJob(job: JobContext): { tenantId: string; listingTargetId: string } {
  const parsed = publishListingJobSchema.safeParse(job.data);
  if (!parsed.success) {
    throw new UnrecoverableError("Payload do job de publicação inválido");
  }
  return parsed.data;
}

function sizeChartCreationOptions({ dependencies: { database }, row }: PublishAttempt) {
  if (row.store.marketplace !== "mercado_livre") {
    return {};
  }
  return {
    sizeChartCreation: {
      reserve: (key: string) => reserveMercadoLivreSizeChart(database, key),
      complete: (key: string, chartId: string) =>
        recordMercadoLivreSizeChart(database, key, chartId),
      release: (key: string) => releaseMercadoLivreSizeChart(database, key),
    },
  };
}

async function callMarketplace(attempt: PublishAttempt) {
  const { dependencies, row } = attempt;
  // Read right after this run's claim, so `attempts` is the claim this run holds.
  const claim = { listingTargetId: row.target.id, attempts: row.target.attempts };
  const input = toPublishProductInput(row, dependencies);

  try {
    const connector = dependencies.connectors[row.store.marketplace];
    const result = await connector.publishProduct(attempt.credentials, input, {
      ...sizeChartCreationOptions(attempt),
      creationStartedAt: row.target.creationStartedAt,
      beforeCreate: () => setTargetCreationStarted(dependencies.database, claim, true),
      creationRejected: () => setTargetCreationStarted(dependencies.database, claim, false),
      creationAbsent: () => setTargetCreationStarted(dependencies.database, claim, false),
    });
    return { result, input };
  } catch (error) {
    return handlePublishFailure(attempt, error);
  }
}

/**
 * The listing already exists on the marketplace here, so a failure must not reach the retry
 * path: another attempt would create a duplicate. The target stays "publishing" and
 * `failStalledPublications` turns it into an error the reseller can check.
 */
async function persistPublishedListing(
  attempt: PublishAttempt,
  result: PublishedListing,
): Promise<void> {
  try {
    await markTargetPublished(attempt.dependencies.database, attempt.listingTargetId, result);
  } catch (error) {
    logger.error("listing.persist_after_publish_failed", {
      tenantId: attempt.tenantId,
      listingTargetId: attempt.listingTargetId,
      externalId: result.externalId,
      error,
    });
    throw new UnrecoverableError(`Anúncio ${result.externalId} criado, mas não foi salvo`);
  }
}

async function publishClaimedTarget(attempt: PublishAttempt): Promise<PublishOutcome> {
  const { result, input } = await callMarketplace(attempt);
  await persistPublishedListing(attempt, result);
  const status = await reconcilePublicationStock(attempt.dependencies, {
    tenantId: attempt.tenantId,
    targetId: attempt.listingTargetId,
    ...(result.recovered === true
      ? {}
      : {
          sent: {
            stock: input.stock,
            priceCents: input.priceCents,
          },
        }),
  });
  logger.info("listing.published", {
    tenantId: attempt.tenantId,
    listingTargetId: attempt.listingTargetId,
    externalId: result.externalId,
  });
  return status === "paused" ? "paused" : "published";
}

async function handlePublishFailure(attempt: PublishAttempt, error: unknown): Promise<never> {
  const { dependencies, job, tenantId, listingTargetId } = attempt;
  await handleStoreAuthError(dependencies.database, attempt.row.store, error);
  const failure = publicationFailure(job, error);
  const { reason, final: isFinal } = failure;
  await markTargetFailed(dependencies.database, listingTargetId, reason, failure);
  logger.warn("listing.publish_failed", { tenantId, listingTargetId, reason, isFinal, error });
  if (isFinal) {
    throw new UnrecoverableError(reason);
  }
  throw error;
}

/** Targets this job must leave alone: already live, owned by another job, failed or paused. */
function outcomeWithoutPublishing(row: TargetForPublishing): PublishOutcome | null {
  if (row.target.status === "published") {
    return "already_published";
  }
  if (row.target.status !== "pending") {
    return "not_pending";
  }
  return null;
}

async function requireSellable(dependencies: PublishDependencies, row: TargetForPublishing) {
  const reason = sellableRefusal(row);

  if (reason !== null) {
    await failPermanently(dependencies, row.target.id, reason);
  }
}

async function requireCredentials(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
): Promise<StoreCredentials> {
  const credentials = publishingCredentials(dependencies, row);

  if (!credentials) {
    return failPermanently(dependencies, row.target.id, DISCONNECTED_STORE_REASON);
  }

  return credentials;
}

/** Waits for the store's rate limit first, so the claim is taken right before the call. */
async function claimWhenRateAllows(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
): Promise<boolean> {
  await dependencies.acquireRateLimit(storeRateKey(row.store));
  return claimTargetForPublishing(dependencies.database, row.target.id);
}

export function createPublishListingProcessor(dependencies: PublishDependencies) {
  const publishGroup = createGroupPublisher(dependencies);
  return async function processPublishListing(job: JobContext): Promise<PublishOutcome> {
    const { tenantId, listingTargetId } = parsePublishJob(job);
    const row = await loadTarget(dependencies, tenantId, listingTargetId);
    const skipped = outcomeWithoutPublishing(row);
    if (skipped) {
      if (
        row.target.externalId !== null &&
        (row.target.status === "published" || row.target.status === "paused")
      ) {
        await reconcilePublicationStock(dependencies, { tenantId, targetId: listingTargetId });
      }
      return skipped;
    }

    if (row.target.closedAt !== null) {
      await endReopenedTarget(dependencies.database, row.target);
      logger.warn("listing.closed_reopened", { tenantId, listingTargetId });
      return "not_pending";
    }

    const groupId = row.target.shopeeGroupId;
    if (groupId !== null && row.store.marketplace === "shopee") {
      return publishGroup(job, row, groupId);
    }

    await requireSellable(dependencies, row);
    await requireCredentials(dependencies, row);
    const held = await holdUntilAiReady(dependencies, row, null);
    if (held !== null) {
      return held;
    }
    const claimed = await claimWhenRateAllows(dependencies, row);
    if (!claimed) {
      return "not_pending";
    }
    const current = await loadTarget(dependencies, tenantId, listingTargetId);
    await requireSellable(dependencies, current);
    const credentials = await requireCredentials(dependencies, current);
    return publishClaimedTarget({
      dependencies,
      job,
      tenantId,
      listingTargetId,
      row: current,
      credentials,
    });
  };
}
export type { PublishDependencies, PublishOutcome } from "./publication-policy.ts";
