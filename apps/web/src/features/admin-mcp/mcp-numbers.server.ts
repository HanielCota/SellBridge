import {
  countStaffShipmentsByGroup,
  summarizeReviewsForModeration,
} from "@sellbridge/database/repositories";
import { scrubText } from "@sellbridge/shared/problem-capture";
import { resolveReportPeriod } from "@sellbridge/shared/report-period";
import { database } from "@/lib/server/database";
import { PLATFORM_MARKETPLACES } from "@/features/admin/connections";
import { platformCard } from "@/features/admin/connections.functions";
import { loadFeeCheckSummary } from "@/features/admin-platform-fee/fee-check.server";
import { loadPlatformRevenue } from "@/features/admin-platform-fee/revenue.server";
import { computeAdminReport } from "@/features/admin-report/admin-report.server";
import {
  type NumbersPeriodInput,
  presentPeriod,
  presentReportFigures,
  presentRevenue,
  presentReviewSummary,
  reportSearchOf,
} from "./mcp-numbers";

/** "Receita do SellBridge": plan revenue and the 4% on supplier payments, totals only. */
export async function loadRevenueForClaude(input: NumbersPeriodInput, now: Date) {
  const search = reportSearchOf(input);
  const [revenue, feeCheck] = await Promise.all([
    loadPlatformRevenue({ search, now }),
    loadFeeCheckSummary({ search, now }),
  ]);
  return presentRevenue({
    period: resolveReportPeriod(search, now),
    revenue,
    feeTotals: feeCheck.totals,
  });
}

/** "Relatório do suporte": its headline and indicator figures, without the team's names. */
export async function loadSupportReportForClaude(input: NumbersPeriodInput, now: Date) {
  const period = resolveReportPeriod(reportSearchOf(input), now);
  const report = await computeAdminReport(period, now);
  return {
    period: presentPeriod(period),
    headlines: presentReportFigures(report.headlines),
    indicators: presentReportFigures(report.indicators),
  };
}

/** "Envios": how many parcels sit in each group right now. */
export async function loadShipmentCountsForClaude() {
  return { parcelsByGroup: await countStaffShipmentsByGroup(database) };
}

/** "Conexões": each marketplace's health, store counts and most frequent failures. */
export async function loadMarketplacesForClaude(now: Date) {
  const cards = await Promise.all(
    PLATFORM_MARKETPLACES.map((marketplace) => platformCard(marketplace, now)),
  );
  return {
    marketplaces: cards.map((card) => ({
      ...card,
      topFailures: card.topFailures.map((failure) => ({
        ...failure,
        text: scrubText(failure.text),
      })),
    })),
  };
}

/** "Avaliações": the average and the low reviews of the period, against the one before. */
export async function loadReviewSummaryForClaude(input: NumbersPeriodInput, now: Date) {
  const period = resolveReportPeriod(reportSearchOf(input), now);
  const summary = await summarizeReviewsForModeration(database, {
    from: period.from,
    to: period.to,
    previousFrom: period.previous.from,
    previousTo: period.previous.to,
  });
  return { period: presentPeriod(period), ...presentReviewSummary(summary) };
}
