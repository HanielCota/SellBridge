import { logger } from "@sellbridge/shared/logger";

export interface SupplierAutoAcceptDependencies {
  /** Accepts the parcels paid and released since their forward; returns the ids accepted. */
  readonly acceptReleased: () => Promise<string[]>;
  /** Cancels the paid parcels still out of stock past their deadline; returns the ids cancelled. */
  readonly cancelOverdueOutOfStock: () => Promise<string[]>;
}

/**
 * Accepts, for their suppliers, the parcels released after the forward: the payment approved,
 * the receiving account connected, or the item back in stock. The forward already accepts what
 * is released at once, so a round usually finds nothing. Held, unreleased or short parcels stay
 * waiting (`acceptReleasedShipments`); a paid one still short past its deadline is cancelled, so
 * its money goes back to the reseller. A failed round throws, so the queue records and retries it.
 */
export function createSupplierAutoAcceptProcessor(dependencies: SupplierAutoAcceptDependencies) {
  return async function processSupplierAutoAccept(): Promise<{
    accepted: number;
    cancelled: number;
  }> {
    const accepted = await dependencies.acceptReleased();
    if (accepted.length > 0) {
      logger.info("supplier_auto_accept.round_accepted", { accepted: accepted.length });
    }
    const cancelled = await dependencies.cancelOverdueOutOfStock();
    if (cancelled.length > 0) {
      logger.info("supplier_auto_accept.round_cancelled_out_of_stock", {
        cancelled: cancelled.length,
      });
    }
    return { accepted: accepted.length, cancelled: cancelled.length };
  };
}
