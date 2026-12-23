/** Mirrors the `listing_target_status` enum of the database. */
export type ListingTargetStatus = "pending" | "publishing" | "published" | "error" | "paused";

/** Statuses of a publication still on its way to the marketplace. */
export const ACTIVE_TARGET_STATUSES = [
  "pending",
  "publishing",
] as const satisfies readonly ListingTargetStatus[];

/** The only status a failed publication can be put back in the queue from. */
export const RETRYABLE_TARGET_STATUS = "error" satisfies ListingTargetStatus;

/** Whether a publication in this status may go back to the queue. */
export function canRetryTarget(status: ListingTargetStatus): boolean {
  return status === RETRYABLE_TARGET_STATUS;
}

/** One store of a listing, as far as editing the listing's title is concerned. */
export interface TitleEditTarget {
  readonly status: ListingTargetStatus;
  /** Whether the marketplace already holds an ad for it (an id or a link came back). */
  readonly onMarketplace: boolean;
}

/**
 * The title may change only while no marketplace holds the ad: every store failed and none
 * created it, so the retry publishes the new title and nothing live drifts from it.
 */
export function canEditListingTitle(targets: readonly TitleEditTarget[]): boolean {
  if (targets.length === 0) {
    return false;
  }
  return targets.every((target) => canRetryTarget(target.status) && !target.onMarketplace);
}

export interface PauseTransition {
  readonly from: ListingTargetStatus;
  readonly to: ListingTargetStatus;
}

/** Pausing only affects live publications; resuming only affects paused ones. */
export function pauseTransition(paused: boolean): PauseTransition {
  if (paused) {
    return { from: "published", to: "paused" };
  }
  return { from: "paused", to: "published" };
}

/** Shown on a publication SellBridge ended before it went out (decision of 23/12/2026). */
export const CLOSED_LISTING_REASON =
  "Este anúncio não foi ao ar e foi encerrado. Para vender este produto, publique de novo pelo Catálogo.";
