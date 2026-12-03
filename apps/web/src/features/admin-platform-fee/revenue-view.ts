import type { PlatformSubscriber, ResellerNearFreeLimit } from "@sellbridge/database/repositories";

export interface PlatformRevenue {
  plans: {
    /** Plan charges paid in the period, in cents. */
    receivedCents: number;
    chargeCount: number;
    /** Accounts whose first monthly fee was paid in the period. */
    newSubscribers: number;
  };
  /** Accounts paying a plan now, the newest subscriber first. */
  subscribers: { lines: PlatformSubscriber[]; total: number };
  /** Resellers with no plan close to or past the free sales, the most used first. */
  nearFreeLimit: { lines: ResellerNearFreeLimit[]; hasMore: boolean };
}
