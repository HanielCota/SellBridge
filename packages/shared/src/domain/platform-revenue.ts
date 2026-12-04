import { FREE_SALE_LIMIT } from "./billing.ts";

/** From this many free sales used, a reseller with no plan shows on the revenue page. */
export const NEAR_FREE_SALE_LIMIT = 15;

/** The billing states of an account that pays a plan (late included, still in its grace). */
export const SUBSCRIBED_BILLING_STATUSES = ["active", "trialing", "past_due"] as const;

export type FreeSalesStanding = "near" | "reached";

/**
 * Where a reseller with no plan stands on the free sales: `reached` once all are used (it must
 * subscribe to sell again), `near` from `NEAR_FREE_SALE_LIMIT`, null below it.
 *
 * @throws {RangeError} When `salesUsed` is negative or not an integer.
 */
export function freeSalesStanding(salesUsed: number): FreeSalesStanding | null {
  if (!Number.isInteger(salesUsed) || salesUsed < 0) {
    throw new RangeError(`Free sales used must be a non-negative integer: ${salesUsed}`);
  }
  if (salesUsed >= FREE_SALE_LIMIT) {
    return "reached";
  }
  if (salesUsed >= NEAR_FREE_SALE_LIMIT) {
    return "near";
  }
  return null;
}
