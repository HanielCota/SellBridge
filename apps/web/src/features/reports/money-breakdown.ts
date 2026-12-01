import type { SalesSummary } from "@sellbridge/database/repositories";
import type { ReportMetricRow } from "@/features/report-kit/report-model";
import { marginOf } from "./seller-report";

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

function headlineRow(
  row: Pick<ReportMetricRow, "label" | "base" | "count" | "countFormat" | "previous">,
): ReportMetricRow {
  return {
    kind: "metric",
    rate: null,
    rateFormat: "rate",
    target: null,
    sense: "higher_is_better",
    indent: false,
    ...row,
  };
}

/**
 * The summary tab's four cards, built like the sales report's so the same figure reads the same
 * on both: revenue, profit, margin (computed as the report does) and sales.
 */
export function summaryHeadlines(current: SalesSummary, previous: SalesSummary): ReportMetricRow[] {
  return [
    headlineRow({
      label: "Receita",
      base: "o que os compradores pagaram nas vendas do período; cancelados não entram",
      count: current.revenueCents,
      countFormat: "cents",
      previous: previous.revenueCents,
    }),
    headlineRow({
      label: "Lucro",
      base: "receita menos o custo do fornecedor, as taxas do marketplace e os reembolsos",
      count: current.profitCents,
      countFormat: "cents",
      previous: previous.profitCents,
    }),
    headlineRow({
      label: "Margem de lucro",
      base: "lucro sobre a receita das vendas com custo informado",
      count: marginOf(current),
      countFormat: "rate",
      previous: marginOf(previous),
    }),
    headlineRow({
      label: "Vendas",
      base: "pedidos pagos, enviados ou entregues no período",
      count: current.orders,
      countFormat: "count",
      previous: previous.orders,
    }),
  ];
}
