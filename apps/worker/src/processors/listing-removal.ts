import { remoteRemovalRefusal } from "@sellbridge/shared/listing-removal";
import {
  finishTargetRemoval,
  listingsWithOpenOrders,
  OPEN_ORDER_REFUSAL,
  refuseTargetRemoval,
  shopeeGroupRemovalRefusal,
  type TargetDueForRemoval,
  targetsDueForRemoval,
} from "@sellbridge/database/repositories/listing-removal";
import type { Database } from "@sellbridge/database/client";
import { isRetryableError, type MarketplaceConnector } from "@sellbridge/marketplaces";
import { userMessageOr } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { listingRemovalJobSchema } from "@sellbridge/shared/queues";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import type { JobContext } from "../lib/job-context.ts";
import { resolveStoreCredentials, storeRateKey } from "../lib/store-access.ts";

export interface ListingRemovalDependencies {
  database: Database;
  connectors: Record<
    TargetDueForRemoval["store"]["marketplace"],
    Pick<MarketplaceConnector, "endListing">
  >;
  cipher: TokenCipher;
  acquireRateLimit: (key: string) => Promise<void>;
}

const STORE_DISCONNECTED_REFUSAL =
  "A loja está desconectada do SellBridge. Conecte a loja de novo em Lojas e tente excluir de novo.";
const NO_ANSWER_REFUSAL =
  "A loja não respondeu ao pedido de exclusão. Tente excluir de novo; se continuar, fale com o suporte.";

/** Ends one store of the publication: on the marketplace when the item ever reached it. */
async function endTarget(
  dependencies: ListingRemovalDependencies,
  target: TargetDueForRemoval,
): Promise<void> {
  if (target.externalId === null) {
    await finishTargetRemoval(dependencies.database, target);
    return;
  }
  const connector = dependencies.connectors[target.store.marketplace];
  const refusal = remoteRemovalRefusal(target.store.marketplace);
  if (refusal !== null || !connector.endListing) {
    await refuseTargetRemoval(
      dependencies.database,
      target.targetId,
      refusal ?? "Esta loja não permite excluir anúncios automaticamente.",
      { pause: false },
    );
    return;
  }
  const credentials = resolveStoreCredentials(dependencies.cipher, target.store);
  if (credentials === null) {
    await refuseTargetRemoval(dependencies.database, target.targetId, STORE_DISCONNECTED_REFUSAL);
    return;
  }
  await dependencies.acquireRateLimit(storeRateKey(target.store));
  const groupRefusal = await shopeeGroupRemovalRefusal(dependencies.database, target);
  if (groupRefusal !== null) {
    await refuseTargetRemoval(dependencies.database, target.targetId, groupRefusal, {
      pause: false,
    });
    return;
  }
  const ended = await connector.endListing(credentials, {
    externalId: target.externalId,
    title: target.title,
  });
  logger.info("listing.removed_from_marketplace", {
    tenantId: target.tenantId,
    listingTargetId: target.targetId,
    marketplace: target.store.marketplace,
    ended,
  });
  await finishTargetRemoval(dependencies.database, target);
}

/**
 * Handles a store the marketplace did not end: a refusal no retry can lift (promotion, holiday
 * mode, revoked access) keeps the publication paused with the reason at once; any other failure
 * is retried, and on the last attempt it is given up the same way.
 */
async function handleFailure(
  dependencies: ListingRemovalDependencies,
  target: TargetDueForRemoval,
  failure: { error: unknown; lastAttempt: boolean },
): Promise<boolean> {
  logger.warn("listing.removal_failed", {
    tenantId: target.tenantId,
    listingTargetId: target.targetId,
    marketplace: target.store.marketplace,
    error: failure.error,
  });
  if (isRetryableError(failure.error) && !failure.lastAttempt) {
    return true;
  }
  const reason = isRetryableError(failure.error)
    ? NO_ANSWER_REFUSAL
    : userMessageOr(failure.error, NO_ANSWER_REFUSAL);
  await refuseTargetRemoval(dependencies.database, target.targetId, reason);
  return false;
}

/**
 * Ends on the marketplace a publication the reseller deleted, once its undo window closed. Each
 * store ends on its own: one refusal does not hold the others. A sale that arrived during the
 * window keeps the whole publication, as asking to delete it would have.
 */
export function createListingRemovalProcessor(dependencies: ListingRemovalDependencies) {
  return async function processListingRemoval(job: JobContext): Promise<void> {
    const data = listingRemovalJobSchema.parse(job.data);
    const due = await targetsDueForRemoval(dependencies.database, data.tenantId, data.listingId);
    const requestedAt = Date.parse(data.requestedAt);
    const targets = due.filter((target) => target.removalRequestedAt.getTime() === requestedAt);
    if (targets.length === 0) {
      return;
    }
    const withOrders = await listingsWithOpenOrders(dependencies.database, data.tenantId, [
      data.listingId,
    ]);
    if (withOrders.has(data.listingId)) {
      for (const target of targets) {
        await refuseTargetRemoval(dependencies.database, target.targetId, OPEN_ORDER_REFUSAL, {
          pause: false,
        });
      }
      return;
    }
    const lastAttempt = job.attemptsMade + 1 >= job.maxAttempts;
    let worthRetrying = false;
    for (const target of targets) {
      try {
        await endTarget(dependencies, target);
      } catch (error) {
        const retry = await handleFailure(dependencies, target, { error, lastAttempt });
        worthRetrying = worthRetrying || retry;
      }
    }
    if (worthRetrying) {
      throw new Error(`Listing ${data.listingId} still has stores to end on the marketplace.`);
    }
  };
}
