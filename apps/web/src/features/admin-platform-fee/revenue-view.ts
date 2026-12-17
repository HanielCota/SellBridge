import type {
  PlatformSubscriber,
  ResellerNearFreeLimit,
  ResellerSales,
} from "@sellbridge/database/repositories";

export interface PlatformRevenue {
  plans: {
    /** What the plan charges paid in the period put in the account, in cents. */
    receivedCents: number;
    /** The same in the period it is compared with. */
    previousReceivedCents: number;
    chargeCount: number;
    /** Accounts whose first monthly fee was paid in the period. */
    newSubscribers: number;
  };
  /** The 4% that arrived in the period it is compared with, in cents. */
  previousFeeReceivedCents: number;
  /** The resellers' sales in the period and in the one it is compared with. */
  sales: { current: ResellerSales; previous: ResellerSales };
  /** Accounts paying a plan now, the newest subscriber first. */
  subscribers: { lines: PlatformSubscriber[]; total: number };
  /** Resellers with no plan close to or past the free sales, the most used first. */
  nearFreeLimit: { lines: ResellerNearFreeLimit[]; hasMore: boolean };
}
