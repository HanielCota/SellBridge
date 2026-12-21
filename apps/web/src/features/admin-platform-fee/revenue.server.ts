import {
  countNewSubscribers,
  countSubscribers,
  listFeeCheckGroups,
  listResellersNearFreeLimit,
  listSubscribers,
  sumPlanRevenue,
  sumResellerSales,
} from "@sellbridge/database/repositories";
import { brazilMidnight } from "@sellbridge/shared/brazil-time";
import { DAY_MILLISECONDS } from "@sellbridge/shared/time";
import { feeCheckTotalsOf } from "@sellbridge/shared/platform-fee-check";
import { resolveReportPeriod } from "@sellbridge/shared/report-period";
import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { database } from "@/lib/server/database";
import type { PlatformRevenue } from "./revenue-view";

/** Lines shown per list; the subscriber count says how many there are in all. */
export const REVENUE_LIST_LIMIT = 100;

/** What the plans brought in during the period, who pays one now and who is about to. */
export async function loadPlatformRevenue(input: {
  search: ReportPeriodSearch;
  now: Date;
}): Promise<PlatformRevenue> {
  const period = resolveReportPeriod(input.search, input.now);
  const days = { fromDate: period.fromDate, toDate: period.toDate };
  const previousDays = { fromDate: period.previous.fromDate, toDate: period.previous.toDate };
  const previousSalesWindow = { from: period.previous.from, to: period.previous.to };
  // Plan payments have a day but no time, so the combined revenue uses the same days for fees.
  const previousFeeWindow = {
    from: period.previous.from,
    to: new Date(brazilMidnight(previousDays.toDate).getTime() + DAY_MILLISECONDS),
  };
  const [plans, previousPlans, newSubscribers, subscribers, subscriberTotal, nearFreeLimit] =
    await Promise.all([
      sumPlanRevenue(database, days),
      sumPlanRevenue(database, previousDays),
      countNewSubscribers(database, days),
      listSubscribers(database, { limit: REVENUE_LIST_LIMIT }),
      countSubscribers(database),
      listResellersNearFreeLimit(database, { now: input.now, limit: REVENUE_LIST_LIMIT + 1 }),
    ]);
  const [previousFeeGroups, currentSales, previousSales] = await Promise.all([
    listFeeCheckGroups(database, previousFeeWindow),
    sumResellerSales(database, { from: period.from, to: period.to }),
    sumResellerSales(database, previousSalesWindow),
  ]);
  return {
    plans: { ...plans, previousReceivedCents: previousPlans.receivedCents, newSubscribers },
    previousFeeReceivedCents: feeCheckTotalsOf(previousFeeGroups).receivedFeeCents,
    sales: { current: currentSales, previous: previousSales },
    subscribers: { lines: subscribers, total: subscriberTotal },
    nearFreeLimit: {
      lines: nearFreeLimit.slice(0, REVENUE_LIST_LIMIT),
      hasMore: nearFreeLimit.length > REVENUE_LIST_LIMIT,
    },
  };
}
