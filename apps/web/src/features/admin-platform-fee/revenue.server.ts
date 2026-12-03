import {
  countNewSubscribers,
  countSubscribers,
  listResellersNearFreeLimit,
  listSubscribers,
  sumPlanRevenue,
} from "@sellbridge/database/repositories";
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
  const [plans, newSubscribers, subscribers, subscriberTotal, nearFreeLimit] = await Promise.all([
    sumPlanRevenue(database, days),
    countNewSubscribers(database, days),
    listSubscribers(database, { limit: REVENUE_LIST_LIMIT }),
    countSubscribers(database),
    listResellersNearFreeLimit(database, { now: input.now, limit: REVENUE_LIST_LIMIT + 1 }),
  ]);
  return {
    plans: { ...plans, newSubscribers },
    subscribers: { lines: subscribers, total: subscriberTotal },
    nearFreeLimit: {
      lines: nearFreeLimit.slice(0, REVENUE_LIST_LIMIT),
      hasMore: nearFreeLimit.length > REVENUE_LIST_LIMIT,
    },
  };
}
