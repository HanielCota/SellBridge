import type {
  OrderStatusCounts,
  SalesSummary,
  SellerReportCase,
  SellerReportCaseKind,
  StoreBreakdown,
  TopProduct,
} from "@sellbridge/database/repositories";
import { baseOf, formatReportValue, rateOf } from "@/features/report-kit/report-format";
import {
  MONTHLY_REPORT_VERSION,
  type MonthlyReport,
  type ReportIndicatorRow,
  type ReportMetricRow,
} from "@/features/report-kit/report-model";
import { sellerReportCases, sellerReportCharts, sellerReportRules } from "./seller-report-charts";

/*
 * The reseller's monthly report ("Relatório de vendas") from the numbers the repositories
 * already give the dashboard and the financial page. Pure: the server function loads, this
 * assembles, so the same numbers always make the same report.
 */

export interface SellerPeriodNumbers {
  summary: SalesSummary;
  statuses: OrderStatusCounts;
  byStore: readonly StoreBreakdown[];
  topProducts: readonly TopProduct[];
}

export interface SellerTrendMonth {
  /** `YYYY-MM`. */
  month: string;
  orders: number;
  profitCents: number;
}

export interface SellerReportInput {
  current: SellerPeriodNumbers;
  previous: SellerPeriodNumbers;
  /** Oldest first, the period's month last. */
  trend: readonly SellerTrendMonth[];
  /** The period's days (`YYYY-MM-DD`, Brazil time) and the sales of each, for the calendar. */
  calendar: {
    fromDate: string;
    toDate: string;
    days: readonly { date: string; orders: number; revenueCents: number }[];
  };
  cases: Record<SellerReportCaseKind, { total: number; items: readonly SellerReportCase[] }>;
}

/** Every order placed in the period, sale or not (unpaid, cancelled, returned). */
export function allOrdersOf(statuses: OrderStatusCounts): number {
  return Object.values(statuses).reduce((total, orders) => total + orders, 0);
}

/** Profit over the revenue of priced sales: sales of unknown cost are in neither. */
export function marginOf(summary: SalesSummary): number | null {
  return rateOf(summary.profitCents, summary.revenueCents - summary.pendingCostRevenueCents);
}

function plural(amount: number, singular: string, pluralWord: string): string {
  return amount === 1 ? singular : pluralWord;
}

function metric(row: Partial<ReportMetricRow> & Pick<ReportMetricRow, "label">): ReportMetricRow {
  return {
    kind: "metric",
    base: null,
    count: null,
    countFormat: "count",
    rate: null,
    rateFormat: "rate",
    previous: null,
    target: null,
    sense: "neutral",
    indent: false,
    ...row,
  };
}

function orderRows(input: SellerReportInput): ReportIndicatorRow[] {
  const { current, previous } = input;
  const all = allOrdersOf(current.statuses);
  const previousAll = allOrdersOf(previous.statuses);
  const ordersBase = baseOf(all, plural(all, "pedido", "pedidos"));
  const problem = (label: string, key: "cancelled" | "returned" | "pending") =>
    metric({
      label,
      base: ordersBase,
      count: current.statuses[key],
      rate: rateOf(current.statuses[key], all),
      previous: rateOf(previous.statuses[key], previousAll),
      sense: key === "pending" ? "neutral" : "lower_is_better",
      indent: true,
    });
  return [
    { kind: "group", label: `Pedidos do período · ${all}`, note: null },
    metric({
      label: "Vendas",
      base: "pagos, enviados ou entregues",
      count: current.summary.orders,
      previous: previous.summary.orders,
      sense: "higher_is_better",
    }),
    problem("Cancelados", "cancelled"),
    problem("Devolvidos", "returned"),
    problem("Aguardando pagamento", "pending"),
  ];
}

/** Unpaid orders stay in the month they were placed until paid, then count where paid. */
function unpaidBaseOf(orders: number): string {
  if (orders === 0) {
    return "nenhum pedido sem pagamento";
  }
  if (orders === 1) {
    return "1 pedido: vira venda no mês em que for pago";
  }
  return `${orders} pedidos: viram venda no mês em que forem pagos`;
}

/** A loss as a negative number; zero stays zero (a -0 reads as "-R$ 0,00"). */
function negativeOf(cents: number): number {
  return cents === 0 ? 0 : -cents;
}

/**
 * "Cancelados de meses anteriores": sales of an earlier month undone in this one, already taken
 * off the revenue above. Left out while neither month has any.
 */
function reversedEarlierRows(summary: SalesSummary, previous: SalesSummary): ReportMetricRow[] {
  if (summary.reversedEarlierOrders === 0 && previous.reversedEarlierOrders === 0) {
    return [];
  }
  const orders = summary.reversedEarlierOrders;
  return [
    metric({
      label: "Cancelados de meses anteriores",
      base: `${orders} ${plural(orders, "venda", "vendas")}, ${plural(orders, "já descontada", "já descontadas")} da receita`,
      count: negativeOf(summary.reversedEarlierRevenueCents),
      countFormat: "cents",
      previous: negativeOf(previous.reversedEarlierRevenueCents),
      sense: "higher_is_better",
      indent: true,
    }),
  ];
}

/** Revenue, the earlier sales it lost, the profit and its margin. */
function revenueAndProfitRows(summary: SalesSummary, previous: SalesSummary): ReportMetricRow[] {
  const pending = summary.pendingCostOrders;
  const pricedRevenue = summary.revenueCents - summary.pendingCostRevenueCents;
  const profitBase =
    pending === 0
      ? "receita menos custo, taxas e reembolsos"
      : `fora ${pending} ${plural(pending, "venda", "vendas")} sem custo informado`;
  return [
    metric({
      label: "Receita",
      count: summary.revenueCents,
      countFormat: "cents",
      previous: previous.revenueCents,
      sense: "higher_is_better",
    }),
    ...reversedEarlierRows(summary, previous),
    metric({
      label: "Lucro",
      base: profitBase,
      count: summary.profitCents,
      countFormat: "cents",
      previous: previous.profitCents,
      sense: "higher_is_better",
    }),
    metric({
      label: "Margem",
      base: `sobre ${formatReportValue(pricedRevenue, "cents")} de receita com custo conhecido`,
      rate: marginOf(summary),
      previous: marginOf(previous),
      sense: "higher_is_better",
      indent: true,
    }),
  ];
}

function moneyRows(input: SellerReportInput): ReportIndicatorRow[] {
  const { summary } = input.current;
  const previous = input.previous.summary;
  const pending = summary.pendingCostOrders;
  return [
    {
      kind: "group",
      label: "Dinheiro das vendas",
      note: "cancelados no mês não entram; os de meses anteriores descontam",
    },
    ...revenueAndProfitRows(summary, previous),
    metric({
      label: "Ticket médio",
      base: baseOf(summary.orders, plural(summary.orders, "venda", "vendas")),
      count: summary.averageTicketCents,
      countFormat: "cents",
      previous: previous.averageTicketCents,
      sense: "higher_is_better",
    }),
    metric({
      label: "Valor aguardando pagamento",
      base: unpaidBaseOf(summary.unpaidOrders),
      count: summary.unpaidTotalCents,
      countFormat: "cents",
      previous: previous.unpaidTotalCents,
      sense: "neutral",
    }),
    metric({
      label: "Sem custo informado",
      base: baseOf(summary.orders, plural(summary.orders, "venda", "vendas")),
      count: pending,
      rate: rateOf(pending, summary.orders),
      previous: rateOf(previous.pendingCostOrders, previous.orders),
      sense: "lower_is_better",
    }),
  ];
}

/** Revenue, profit, sales and what was lost: the month in four cards before the detail. */
function headlinesOf(input: SellerReportInput): ReportMetricRow[] {
  const { current, previous } = input;
  const all = allOrdersOf(current.statuses);
  const previousAll = allOrdersOf(previous.statuses);
  const lost = current.statuses.cancelled + current.statuses.returned;
  const previousLost = previous.statuses.cancelled + previous.statuses.returned;
  return [
    metric({
      label: "Receita",
      base: "o que os compradores pagaram nas vendas do período; cancelados não entram",
      count: current.summary.revenueCents,
      countFormat: "cents",
      previous: previous.summary.revenueCents,
      sense: "higher_is_better",
    }),
    metric({
      label: "Lucro",
      base: "receita menos o custo do fornecedor, as taxas do marketplace e os reembolsos",
      count: current.summary.profitCents,
      countFormat: "cents",
      previous: previous.summary.profitCents,
      sense: "higher_is_better",
    }),
    metric({
      label: "Vendas",
      base: "pedidos pagos, enviados ou entregues no período",
      count: current.summary.orders,
      previous: previous.summary.orders,
      sense: "higher_is_better",
    }),
    metric({
      label: "Cancelados e devolvidos",
      base: baseOf(all, plural(all, "pedido", "pedidos")),
      count: lost,
      rate: rateOf(lost, all),
      previous: rateOf(previousLost, previousAll),
      sense: "lower_is_better",
    }),
  ];
}

export function buildSellerReport(input: SellerReportInput): MonthlyReport {
  return {
    version: MONTHLY_REPORT_VERSION,
    title: "Relatório de vendas",
    itemNoun: "pedido",
    empty: allOrdersOf(input.current.statuses) === 0,
    headlines: headlinesOf(input),
    indicators: [...orderRows(input), ...moneyRows(input)],
    charts: sellerReportCharts(input),
    // "Casos pra olhar" already counts each problem on its tab; a second panel only repeated it.
    attention: null,
    cases: sellerReportCases(input.cases),
    team: null,
    rules: sellerReportRules(),
  };
}
