import { ArrowRightDownIcon, ArrowRightUpIcon } from "@/components/icons/solar";
import type { ReactNode } from "react";
import { formatCents } from "@sellbridge/shared/money";
import { Icon } from "@/components/icons/icon";
import { RevenueChart } from "@/components/overview/revenue-chart";
import {
  averageTicketCents,
  formatMarginChange,
  marginChangePoints,
  splitMoney,
  ticketTrend,
} from "@/features/overview/overview-copy";
import {
  formatPercentChange,
  profitMargin,
  trendOf,
  type Trend,
} from "@/features/reports/dashboard-insights";
import type { PointGrain } from "@/features/reports/dashboard-metrics";
import { formatPercent } from "@/lib/percent";
import { cn } from "@/lib/utils";

interface Totals {
  orders: number;
  revenueCents: number;
  profitCents: number;
  pendingCostRevenueCents: number;
  pendingCostOrders: number;
}

interface Point {
  date: string;
  revenueCents: number;
}

const COUNT = new Intl.NumberFormat("pt-BR");

const GOOD_TONE = "text-emerald-700 dark:text-emerald-300";
const BAD_TONE = "text-destructive";
const NEUTRAL_TONE = "text-muted-foreground";

/** Green when it went up, red when it went down: every figure here is better higher. */
function toneOf(direction: "up" | "down" | "flat" | null): string {
  if (direction === "up") return GOOD_TONE;
  if (direction === "down") return BAD_TONE;
  return NEUTRAL_TONE;
}

function trendLabel(trend: Trend): string {
  if (trend === null) return "sem comparação";
  if (trend.direction === "flat") return "igual";
  if (trend.isOffScale) return "mais de 10×";
  const signed = trend.direction === "down" ? -trend.percent : trend.percent;
  return formatPercentChange(signed);
}

/** The revenue's change as a small pill beside the big number. */
function TrendPill({ trend }: { trend: Trend }) {
  if (trend === null || trend.direction === "flat") {
    return null;
  }
  const up = trend.direction === "up";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-sm font-medium tabular-nums",
        up
          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
          : "bg-destructive/12 text-destructive",
      )}
    >
      <Icon
        icon={up ? ArrowRightUpIcon : ArrowRightDownIcon}
        className="size-3.5"
        aria-hidden="true"
      />
      <span className="sr-only">{up ? "Alta de" : "Queda de"}</span>
      {trendLabel(trend).replace(/^[+−]/, "")}
    </span>
  );
}

function Stat({
  label,
  value,
  change,
  tone,
}: {
  label: string;
  value: string;
  change: ReactNode;
  tone: string;
}) {
  return (
    <div className="grid gap-0.5 px-5 py-4 sm:px-6">
      <dt className="text-footnote font-medium text-muted-foreground">{label}</dt>
      <dd className="font-heading text-lg font-semibold tracking-tight tabular-nums">{value}</dd>
      <dd className={cn("text-footnote tabular-nums", tone)}>{change}</dd>
    </div>
  );
}

function trendStat(trend: Trend): { change: string; tone: string } {
  return {
    change: trendLabel(trend),
    tone: toneOf(trend?.direction ?? null),
  };
}

function pointsDirection(points: number | null): "up" | "down" | null {
  if (points === null || points === 0) return null;
  return points > 0 ? "up" : "down";
}

function marginStat(current: Totals, previous: Totals) {
  const margin = profitMargin(current);
  const points = marginChangePoints(current, previous);
  const tone = toneOf(pointsDirection(points));
  return {
    value: margin === null ? "—" : formatPercent(margin),
    change: points === null ? "sem comparação" : formatMarginChange(points),
    tone,
  };
}

/** Profit, orders, average ticket and margin, each against the period before. */
function SecondaryStats({ current, previous }: { current: Totals; previous: Totals }) {
  const ticket = averageTicketCents(current);
  const margin = marginStat(current, previous);
  return (
    <dl className="overview-stagger mt-auto grid grid-cols-2 border-t border-border sm:grid-cols-4 [&>div]:border-border max-sm:[&>div:nth-child(n+3)]:border-t max-sm:[&>div:nth-child(even)]:border-l sm:[&>div+div]:border-l">
      <Stat
        label="Lucro"
        value={formatCents(current.profitCents)}
        {...trendStat(trendOf(current.profitCents, previous.profitCents))}
      />
      <Stat
        label="Pedidos"
        value={COUNT.format(current.orders)}
        {...trendStat(trendOf(current.orders, previous.orders))}
      />
      <Stat
        label="Ticket médio"
        value={ticket === null ? "—" : formatCents(ticket)}
        {...trendStat(ticketTrend(current, previous))}
      />
      <Stat label="Margem" {...margin} />
    </dl>
  );
}

function previousCaption(previous: Totals, days: number): string {
  const span = days === 1 ? "no dia anterior" : `nos ${days} dias anteriores`;
  return `${formatCents(previous.revenueCents)} ${span}`;
}

/**
 * The period's revenue as the one big number, its chart, and the figures that explain it. Sales
 * of unknown cost stay in the revenue and out of the profit.
 */
export function RevenueCard({
  current,
  previous,
  points,
  previousPoints,
  grain,
  days,
}: {
  current: Totals;
  previous: Totals;
  points: readonly Point[];
  previousPoints: readonly Point[];
  grain: PointGrain;
  days: number;
}) {
  const money = splitMoney(current.revenueCents);
  const pendingCostCopy = current.pendingCostOrders === 1 ? "venda" : "vendas";
  return (
    <section
      aria-labelledby="revenue-label"
      className="surface-card flex flex-col overflow-hidden rounded-3xl bg-card"
    >
      <div className="grid gap-1 px-5 pt-5 sm:px-6 sm:pt-6">
        <h2 id="revenue-label" className="text-footnote font-medium text-muted-foreground">
          Faturamento
        </h2>
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-heading text-4xl font-semibold tracking-tight tabular-nums sm:text-[2.5rem]">
            {money.whole}
            <span className="text-2xl text-muted-foreground/70">{money.fraction}</span>
          </span>
          <TrendPill trend={trendOf(current.revenueCents, previous.revenueCents)} />
        </p>
        <p className="text-footnote text-muted-foreground tabular-nums">
          {previousCaption(previous, days)}
        </p>
      </div>
      <div className="px-2 pt-2 sm:px-3">
        <RevenueChart points={points} previousPoints={previousPoints} grain={grain} />
      </div>
      <ChartLegend />
      {current.pendingCostOrders > 0 ? (
        <p className="px-5 pb-3 text-footnote text-muted-foreground sm:px-6">
          {formatCents(current.pendingCostRevenueCents)} em{" "}
          {COUNT.format(current.pendingCostOrders)} {pendingCostCopy} sem custo informado. Esse
          valor ficou fora do cálculo de lucro e margem.
        </p>
      ) : null}
      <SecondaryStats current={current} previous={previous} />
    </section>
  );
}

function ChartLegend() {
  return (
    <div
      className="flex gap-4 px-5 pb-4 text-footnote text-muted-foreground sm:px-6"
      aria-hidden="true"
    >
      <span className="inline-flex items-center gap-1.5">
        <span className="h-0.5 w-3.5 rounded-full bg-brand" />
        Este período
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="w-3.5 border-t-2 border-dashed border-muted-foreground/60" />
        Período anterior
      </span>
    </div>
  );
}
