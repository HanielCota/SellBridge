import type { Database } from "@sellbridge/database";
import {
  endCancelRequests,
  endReturnReviews,
  startCancelRequests,
  startReturnReviews,
  type ReturnReviewChange,
} from "@sellbridge/database/repositories";
import { isReturnUnderReview, type MarketplaceOrderBatch } from "@sellbridge/marketplaces";

/** Orders whose return is under review: a request to cancel before it is over. */
async function recordReturns(database: Database, change: ReturnReviewChange): Promise<void> {
  await endCancelRequests(database, change, "return");
  await startReturnReviews(database, change);
}

/** Records what the marketplace is deciding on one order, from the refusal its read gave. */
export async function recordOrderUnderReview(
  database: Database,
  error: unknown,
  change: ReturnReviewChange,
): Promise<void> {
  if (isReturnUnderReview(error)) {
    await recordReturns(database, change);
    return;
  }
  await startCancelRequests(database, change);
}

/** Records the returns and the requests to cancel a list of orders came with. */
export async function recordBatchReviews(
  database: Database,
  batch: Pick<MarketplaceOrderBatch, "returnsUnderReview" | "cancelRequests">,
  read: Pick<ReturnReviewChange, "storeConnectionId" | "now">,
): Promise<void> {
  await recordReturns(database, { ...read, externalOrderIds: batch.returnsUnderReview ?? [] });
  await startCancelRequests(database, { ...read, externalOrderIds: batch.cancelRequests ?? [] });
}

/**
 * These orders came with a status of their own: nothing on them is under review any more. Returns
 * the ones whose buyer asked to cancel and that are still to be posted.
 */
export async function endOrderReviews(
  database: Database,
  change: ReturnReviewChange,
): Promise<{ id: string }[]> {
  await endReturnReviews(database, change);
  return endCancelRequests(database, change);
}
