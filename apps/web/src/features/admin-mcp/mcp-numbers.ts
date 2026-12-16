import type { ModerationSummary } from "@sellbridge/database/repositories";
import type { FeeCheckTotals } from "@sellbridge/shared/platform-fee-check";
import type { ReportPeriod } from "@sellbridge/shared/report-period";
import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { z } from "zod";
import type { PlatformRevenue } from "@/features/admin-platform-fee/revenue-view";
import type { ReportIndicatorRow, ReportMetricRow } from "@/features/report-kit/report-model";

/** The same choice the admin report pages offer: one month, or a range of days. */
export const numbersPeriodInputSchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use o mês no formato AAAA-MM, como 2026-11.")
    .optional()
    .describe("A month as YYYY-MM. Omit month, from and to for the current month."),
  from: z.iso
    .date("Use o dia no formato AAAA-MM-DD, como 2026-11-01.")
    .optional()
    .describe("First day of a range (YYYY-MM-DD, Brazil time), together with to."),
  to: z.iso
    .date("Use o dia no formato AAAA-MM-DD, como 2026-11-30.")
    .optional()
    .describe("Last day of the range (YYYY-MM-DD), inclusive."),
});
export type NumbersPeriodInput = z.output<typeof numbersPeriodInputSchema>;

export function reportSearchOf(input: NumbersPeriodInput): ReportPeriodSearch {
  return { mes: input.month, de: input.from, ate: input.to };
}

export function presentPeriod(period: ReportPeriod) {
  return {
    month: period.month,
    fromDate: period.fromDate,
    toDate: period.toDate,
    days: period.days,
    comparedWith: { fromDate: period.previous.fromDate, toDate: period.previous.toDate },
  };
}

/** Only totals leave: the page's subscriber and supplier lists carry names, so they stay out. */
export function presentRevenue(input: {
  period: ReportPeriod;
  revenue: PlatformRevenue;
  feeTotals: FeeCheckTotals;
}) {
  return {
    period: presentPeriod(input.period),
    amountsIn: "BRL cents",
    plans: input.revenue.plans,
    subscribersNow: input.revenue.subscribers.total,
    supplierPayments: input.feeTotals,
  };
}

function isMetric(row: ReportIndicatorRow): row is ReportMetricRow {
  return row.kind === "metric";
}

/** The report's labelled figures; its team cards and case lists name people, so they stay out. */
export function presentReportFigures(rows: readonly ReportIndicatorRow[]) {
  return rows.filter(isMetric).map((row) => ({
    label: row.label,
    count: row.count,
    countFormat: row.countFormat,
    rate: row.rate,
    rateFormat: row.rateFormat,
    base: row.base,
    previous: row.previous,
  }));
}

export function presentReviewSummary(summary: ModerationSummary) {
  return {
    averageStars: summary.average,
    previousAverageStars: summary.previousAverage,
    reviews: summary.total,
    lowReviews: summary.low,
    previousLowReviews: summary.previousLow,
    topComplaint: summary.topComplaint,
  };
}
