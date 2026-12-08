import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import { formatCents } from "@sellbridge/shared/money";
import type { PeriodPreset } from "@sellbridge/shared/schemas";
import {
  explainRevenue,
  profitMargin,
  trendOf,
  type Trend,
} from "@/features/reports/dashboard-insights";
import { formatDateRange } from "@/features/reports/dashboard-metrics";

/** Where the overview reads the hour: the reseller is in Brazil, wherever the server runs. */
const BRAZIL_HOUR = new Intl.DateTimeFormat("pt-BR", {
  hour: "numeric",
  hourCycle: "h23",
  timeZone: BRAZIL_TIME_ZONE,
});

export function brazilHour(now: Date): number {
  return Number(BRAZIL_HOUR.format(now));
}

/** "Bom dia" until noon, "Boa tarde" until 18h, "Boa noite" after that. */
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return "Bom dia";
  if (hour >= 12 && hour < 18) return "Boa tarde";
  return "Boa noite";
}

/** The first word of the account's name, or null when the name is blank. */
export function firstNameOf(fullName: string): string | null {
  const first = fullName.trim().split(/\s+/)[0];
  if (first === undefined || first.length === 0) {
    return null;
  }
  return first;
}

/** "Boa tarde, Ana", or the greeting alone when there is no name to use. */
export function overviewGreeting(fullName: string, hour: number): string {
  const name = firstNameOf(fullName);
  const greeting = greetingFor(hour);
  return name === null ? greeting : `${greeting}, ${name}`;
}

interface PeriodWords {
  preset: PeriodPreset;
  fromDate: string;
  toDate: string;
  days: number;
}

/** How the summary sentence opens: "Hoje", "Nos últimos 30 dias", "De 1 de nov. – 9 de nov.". */
export function periodOpening(period: PeriodWords): string {
  if (period.preset === "today") return "Hoje";
  if (period.preset === "custom") return `De ${formatDateRange(period.fromDate, period.toDate)}`;
  return `Nos últimos ${period.days} dias`;
}

interface SalesTotals {
  orders: number;
  revenueCents: number;
}

/** The summary under the greeting, in three parts so the amount can stand out. */
export interface OverviewStory {
  before: string;
  amount: string | null;
  after: string;
}

function ordersPhrase(orders: number): string {
  return orders === 1 ? "1 pedido" : `${orders} pedidos`;
}

function comparisonPhrase(current: SalesTotals, previous: SalesTotals, days: number): string {
  const story = explainRevenue(current, previous);
  const reference = days === 1 ? "que no dia anterior" : "que no período anterior";
  if (story.kind === "no-baseline") return ".";
  if (story.kind === "flat") return `, o mesmo ${reference}.`;
  const direction = story.revenue > 0 ? "a mais" : "a menos";
  return `, ${Math.abs(story.revenue)}% ${direction} ${reference}.`;
}

/**
 * One plain sentence about the period: how much was sold, in how many orders, and how it compares
 * with the period before. With no sale yet it says so instead of showing zeros.
 */
export function overviewStory(
  period: PeriodWords,
  current: SalesTotals,
  previous: SalesTotals,
): OverviewStory {
  const opening = periodOpening(period);
  if (current.revenueCents <= 0) {
    return { before: `${opening}, nenhuma venda por enquanto.`, amount: null, after: "" };
  }
  return {
    before: `${opening} você vendeu `,
    amount: formatCents(current.revenueCents),
    after: ` em ${ordersPhrase(current.orders)}${comparisonPhrase(current, previous, period.days)}`,
  };
}

/** The revenue split for display: "R$ 12.480" and ",90", so the cents can step back. */
export function splitMoney(cents: number): { whole: string; fraction: string } {
  const formatted = formatCents(cents);
  const comma = formatted.lastIndexOf(",");
  if (comma === -1) {
    return { whole: formatted, fraction: "" };
  }
  return { whole: formatted.slice(0, comma), fraction: formatted.slice(comma) };
}

/** Revenue per order, or null with no order. */
export function averageTicketCents(totals: SalesTotals): number | null {
  if (totals.orders <= 0) {
    return null;
  }
  return Math.round(totals.revenueCents / totals.orders);
}

interface MarginTotals {
  revenueCents: number;
  profitCents: number;
  pendingCostRevenueCents: number;
}

/**
 * The margin's change in percentage points ("+1,2 p.p."): a relative change of a percentage
 * ("+5%" of 23%) reads as something else. Null when either period has no margin.
 */
export function marginChangePoints(current: MarginTotals, previous: MarginTotals): number | null {
  const now = profitMargin(current);
  const before = profitMargin(previous);
  if (now === null || before === null) {
    return null;
  }
  return Math.round((now - before) * 1000) / 10;
}

const POINTS = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

export function formatMarginChange(points: number): string {
  if (points === 0) return "igual";
  const sign = points > 0 ? "+" : "−";
  return `${sign}${POINTS.format(Math.abs(points))} p.p.`;
}

export function ticketTrend(current: SalesTotals, previous: SalesTotals): Trend {
  return trendOf(averageTicketCents(current), averageTicketCents(previous));
}

interface FirstSaleInput {
  setupPending: boolean;
  orders: number;
  cancelledOrders: number;
  previousOrders: number;
  /** The default view (the last 30 days); any other period was picked on purpose. */
  onDefaultPeriod: boolean;
}

/**
 * Before the first sale every number is zero and the page shows the way to it instead. A period
 * the person picked is never that: a quiet "Hoje" swapped the page and hid the period buttons.
 */
export function isBeforeFirstSale(input: FirstSaleInput): boolean {
  if (!input.onDefaultPeriod || !input.setupPending) {
    return false;
  }
  return input.orders === 0 && input.cancelledOrders === 0 && input.previousOrders === 0;
}
