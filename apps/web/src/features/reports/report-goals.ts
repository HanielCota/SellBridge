import type { ReportPeriodKind } from "@sellbridge/shared/report-period";
import { formatCents, parseBrlToCents } from "@sellbridge/shared/money";
import { z } from "zod";
import type { MonthlyReport, ReportIndicatorRow } from "@/features/report-kit/report-model";

/** How a goal is typed and stored: orders, cents, or basis points (1/100 of a percent). */
export type ReportGoalUnit = "count" | "cents" | "rate";

export interface ReportGoalDefinition {
  metric: string;
  /** The indicator row it attaches to, by its label in the sales report. */
  label: string;
  /** "min" for numbers to reach, "max" for problems to keep low. */
  kind: "min" | "max";
  unit: ReportGoalUnit;
  /** What the field shows as an example. */
  example: string;
}

/** Counts and money grow with the days, so their goal only compares with a whole month. */
export const REPORT_GOALS = [
  { metric: "orders", label: "Vendas", kind: "min", unit: "count", example: "100" },
  { metric: "revenue", label: "Receita", kind: "min", unit: "cents", example: "20.000,00" },
  { metric: "profit", label: "Lucro", kind: "min", unit: "cents", example: "4.000,00" },
  { metric: "margin", label: "Margem", kind: "min", unit: "rate", example: "20" },
  { metric: "ticket", label: "Ticket médio", kind: "min", unit: "cents", example: "80,00" },
  { metric: "cancelled", label: "Cancelados", kind: "max", unit: "rate", example: "5" },
  { metric: "returned", label: "Devolvidos", kind: "max", unit: "rate", example: "3" },
  {
    metric: "cost_pending",
    label: "Sem custo informado",
    kind: "max",
    unit: "rate",
    example: "10",
  },
] as const satisfies readonly ReportGoalDefinition[];

export type ReportGoalEntry = (typeof REPORT_GOALS)[number];
export type ReportGoalMetric = ReportGoalEntry["metric"];

export interface ReportGoal {
  metric: ReportGoalMetric;
  /** In the goal's unit: orders, cents or basis points. */
  value: number;
}

/** The money field holds up to R$ 9.999.999,99. */
const MAX_MONEY_GOAL_CENTS = 999_999_999;
const MAX_ORDERS_GOAL = 1_000_000;
const BASIS_POINTS_PER_PERCENT = 100;
/** A 100% margin never happens (the product always costs something); a 100% ceiling always holds. */
const MAX_RATE_GOAL_BASIS_POINTS = 100 * BASIS_POINTS_PER_PERCENT - 1;
const BASIS_POINTS_PER_UNIT = 10_000;

const MAX_BY_UNIT: Record<ReportGoalUnit, number> = {
  count: MAX_ORDERS_GOAL,
  cents: MAX_MONEY_GOAL_CENTS,
  rate: MAX_RATE_GOAL_BASIS_POINTS,
};

const definitionByMetric = new Map<string, ReportGoalDefinition>(
  REPORT_GOALS.map((definition) => [definition.metric, definition]),
);

const definitionByLabel = new Map<string, ReportGoalEntry>(
  REPORT_GOALS.map((definition) => [definition.label, definition]),
);

function isValueInRange(goal: ReportGoal): boolean {
  const definition = definitionByMetric.get(goal.metric);
  if (definition === undefined) {
    return false;
  }
  const lowest = definition.kind === "min" ? 1 : 0;
  return goal.value >= lowest && goal.value <= MAX_BY_UNIT[definition.unit];
}

const metricSchema = z.enum(REPORT_GOALS.map((definition) => definition.metric));

const goalSchema = z
  .object({ metric: metricSchema, value: z.number().int() })
  .refine(isValueInRange, { message: "Report goal value out of range" });

/**
 * Goals that cannot both make sense, keyed by the field to fix: a profit is part of the revenue,
 * and one sale cannot be worth more than the month's revenue.
 */
export function goalConflicts(goals: readonly ReportGoal[]): Map<ReportGoalMetric, string> {
  const byMetric = new Map(goals.map((goal) => [goal.metric, goal.value]));
  const conflicts = new Map<ReportGoalMetric, string>();
  const revenue = byMetric.get("revenue");
  if (revenue === undefined) {
    return conflicts;
  }
  const profit = byMetric.get("profit");
  if (profit !== undefined && profit >= revenue) {
    conflicts.set(
      "profit",
      `O lucro sai da receita: use menos que a meta de receita (${formatCents(revenue)})`,
    );
  }
  const ticket = byMetric.get("ticket");
  if (ticket !== undefined && ticket > revenue) {
    conflicts.set(
      "ticket",
      `Uma venda não passa da receita do mês: use até ${formatCents(revenue)}`,
    );
  }
  return conflicts;
}

/** What the goals dialog sends: every goal at once, each indicator at most once. */
export const reportGoalsInputSchema = z.object({
  goals: z
    .array(goalSchema)
    .max(REPORT_GOALS.length)
    .refine((goals) => new Set(goals.map((goal) => goal.metric)).size === goals.length, {
      message: "Report goal repeated",
    })
    .refine((goals) => goalConflicts(goals).size === 0, {
      message: "Report goals contradict each other",
    }),
});

/** Keeps the stored goals the report still knows, dropping any metric no longer offered. */
export function knownGoals(stored: readonly { metric: string; value: number }[]): ReportGoal[] {
  const goals: ReportGoal[] = [];
  for (const row of stored) {
    const parsed = goalSchema.safeParse(row);
    if (parsed.success) {
      goals.push(parsed.data);
    }
  }
  return goals;
}

type FieldResult = { goal: ReportGoal | null; problem: null } | { goal: null; problem: string };

const PERCENT_PATTERN = /^\d{1,3}(,\d{1,2})?$/;
const ORDERS_PATTERN = /^\d{1,7}$/;

function percentToBasisPoints(typed: string): number | null {
  if (!PERCENT_PATTERN.test(typed)) {
    return null;
  }
  const [whole = "0", fraction = ""] = typed.split(",");
  return Number(whole) * BASIS_POINTS_PER_PERCENT + Number(fraction.padEnd(2, "0"));
}

function parseTyped(unit: ReportGoalUnit, typed: string): number | null {
  if (unit === "cents") {
    return parseBrlToCents(typed);
  }
  if (unit === "rate") {
    return percentToBasisPoints(typed.replace("%", "").trim());
  }
  return ORDERS_PATTERN.test(typed) ? Number(typed) : null;
}

const FORMAT_HINT: Record<ReportGoalUnit, string> = {
  count: "Digite só números, por exemplo 100",
  cents: "Digite o valor, por exemplo 20.000,00",
  rate: "Digite a porcentagem, por exemplo 5 ou 2,5",
};

const RANGE_HINT: Record<ReportGoalUnit, Record<"min" | "max", string>> = {
  count: { min: "Use de 1 a 1.000.000 vendas", max: "Use até 1.000.000 vendas" },
  cents: { min: "Use de R$ 0,01 a R$ 9.999.999,99", max: "Use até R$ 9.999.999,99" },
  rate: {
    min: "Use de 0,01% a 99,99%: a margem nunca chega a 100%, sempre há o custo do produto",
    max: "Use de 0% a 99,99%: no máximo 100% vale para qualquer mês",
  },
};

/** Reads one field of the dialog: empty means no goal; otherwise a goal or how to fix it. */
export function readGoalField(definition: ReportGoalEntry, typed: string): FieldResult {
  const trimmed = typed.trim();
  if (trimmed === "") {
    return { goal: null, problem: null };
  }
  const value = parseTyped(definition.unit, trimmed);
  if (value === null) {
    return { goal: null, problem: FORMAT_HINT[definition.unit] };
  }
  const goal: ReportGoal = { metric: definition.metric, value };
  if (!isValueInRange(goal)) {
    return { goal: null, problem: RANGE_HINT[definition.unit][definition.kind] };
  }
  return { goal, problem: null };
}

const fieldPercentFormatter = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const fieldMoneyFormatter = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** A saved goal as its field shows it again: "20.000,00", "2,5" or "100". */
export function goalFieldText(unit: ReportGoalUnit, value: number): string {
  if (unit === "cents") {
    return fieldMoneyFormatter.format(value / 100);
  }
  if (unit === "rate") {
    return fieldPercentFormatter.format(value / BASIS_POINTS_PER_PERCENT);
  }
  return String(value);
}

/** The goal in the report's own scale: a rate as 0–1, the rest as stored. */
function reportValueOf(unit: ReportGoalUnit, value: number): number {
  return unit === "rate" ? value / BASIS_POINTS_PER_UNIT : value;
}

function withGoal(
  row: ReportIndicatorRow,
  goals: ReadonlyMap<string, number>,
  periodKind: ReportPeriodKind,
): ReportIndicatorRow {
  if (row.kind !== "metric") {
    return row;
  }
  const definition = definitionByLabel.get(row.label);
  const value = definition === undefined ? undefined : goals.get(definition.metric);
  if (definition === undefined || value === undefined) {
    return row;
  }
  if (definition.unit !== "rate" && periodKind !== "month") {
    return row;
  }
  return {
    ...row,
    target: { kind: definition.kind, value: reportValueOf(definition.unit, value) },
  };
}

/**
 * Puts the reseller's goals on the report's indicator rows. Applied after the report is served,
 * so a closed month kept as a snapshot still shows the goals as they are today. Count and money
 * goals are monthly: a custom date range shows only the rate goals.
 */
export function applyReportGoals(
  report: MonthlyReport,
  goals: readonly ReportGoal[],
  periodKind: ReportPeriodKind,
): MonthlyReport {
  if (goals.length === 0) {
    return report;
  }
  const byMetric = new Map(goals.map((goal) => [goal.metric, goal.value]));
  return {
    ...report,
    indicators: report.indicators.map((row) => withGoal(row, byMetric, periodKind)),
  };
}
