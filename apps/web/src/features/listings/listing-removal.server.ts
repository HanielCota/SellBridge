import {
  cancelListingRemoval,
  type ListingRemovalRequest,
  requestListingRemoval,
} from "@sellbridge/database/repositories/listing-removal";
import { conflictError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { enqueueListingRemovals } from "@/lib/server/queues";

const QUEUE_UNAVAILABLE =
  "Não deu para excluir agora. Nada foi apagado; tente de novo em alguns instantes.";

/**
 * Deletes publications for good in every store, for the reseller's button or any routine that
 * needs it (the regrouping of old listings, for one). Refused listings come back with the reason;
 * the rest can be undone for a few seconds before the worker ends them on the marketplace.
 */
export async function deleteListingsForTenant(
  tenantId: string,
  listingIds: readonly string[],
): Promise<ListingRemovalRequest> {
  const requestedAt = new Date();
  const result = await requestListingRemoval(database, tenantId, listingIds, requestedAt);
  try {
    await enqueueListingRemovals(
      result.requested.map((listingId) => ({ tenantId, listingId })),
      requestedAt,
    );
  } catch (error) {
    logger.error("listing.removal_enqueue_failed", { tenantId, error });
    if (result.requested.length > 0) {
      await cancelListingRemoval(database, tenantId, result.requested, requestedAt);
    }
    throw conflictError(QUEUE_UNAVAILABLE);
  }
  logger.info("listing.removal_requested", {
    tenantId,
    requested: result.requested.length,
    refused: result.refused.length,
  });
  return result;
}

/** Brings back publications whose deletion has not reached the marketplace yet. */
export async function undoListingDeletionForTenant(
  tenantId: string,
  listingIds: readonly string[],
): Promise<{ kept: string[] }> {
  const kept = await cancelListingRemoval(database, tenantId, listingIds);
  logger.info("listing.removal_undone", { tenantId, kept: kept.length });
  return { kept };
}
