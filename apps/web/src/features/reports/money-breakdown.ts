import type { SalesSummary } from "@sellbridge/database/repositories";

export type MoneyPartKey = "cost" | "fee" | "refund" | "pendingCost" | "commission" | "profit";

export interface MoneyPart {
  readonly key: MoneyPartKey;
  readonly cents: number;
  readonly previousCents: number;
  /** Share of the period's revenue, 0 to 1; null when nothing was sold. */
  readonly shareOfRevenue: number | null;
}

type PartReader = (summary: SalesSummary) => number;

const PART_READERS: ReadonlyArray<readonly [MoneyPartKey, PartReader]> = [
  ["cost", (summary) => summary.costCents],
  ["fee", (summary) => summary.feeCents],
  ["refund", (summary) => summary.refundCents],
  ["pendingCost", (summary) => summary.pendingCostRevenueCents],
  ["commission", (summary) => summary.commissionCents],
  ["profit", (summary) => summary.profitCents],
];

/** Parts that only show up when they moved in one of the two periods. */
const OPTIONAL_PARTS: ReadonlySet<MoneyPartKey> = new Set(["refund", "pendingCost", "commission"]);

function shareOf(cents: number, revenueCents: number): number | null {
  if (revenueCents <= 0) {
    return null;
  }
  const share = cents / revenueCents;
  return Number.isFinite(share) ? share : null;
}

/**
 * Splits the period's revenue into where it went (products, fees, refunds, sales without a cost,
 * commissions and what was left), each beside the same part of the period before.
 */
export function moneyBreakdown(current: SalesSummary, previous: SalesSummary): MoneyPart[] {
  const parts: MoneyPart[] = [];
  for (const [key, read] of PART_READERS) {
    const cents = read(current);
    const previousCents = read(previous);
    if (OPTIONAL_PARTS.has(key) && cents === 0 && previousCents === 0) {
      continue;
    }
    parts.push({ key, cents, previousCents, shareOfRevenue: shareOf(cents, current.revenueCents) });
  }
  return parts;
}

/** Profit as a share of revenue, 0 to 1 (negative on a loss); null when nothing was sold. */
export function profitMargin(summary: SalesSummary): number | null {
  return shareOf(summary.profitCents, summary.revenueCents);
}

/** The margin change in percentage points, rounded to one decimal; null without both margins. */
export function marginChangeInPoints(current: SalesSummary, previous: SalesSummary): number | null {
  const now = profitMargin(current);
  const before = profitMargin(previous);
  if (now === null || before === null) {
    return null;
  }
  return Math.round((now - before) * 1000) / 10;
}
