import { brazilDay } from "@sellbridge/shared/brazil-time";
import { brazilMonthOf, type ReportPeriod } from "@sellbridge/shared/report-period";
import type {
  SupportPerformanceReport,
  SupportPeriod,
} from "@sellbridge/shared/support-performance";

/**
 * The calendar unit a period covers. A month or a day can still be running; a rolling window
 * ("últimos 30 dias") or a chosen range is always a whole window compared with one of its size.
 */
export type CalendarSpan =
  { unit: "month"; month: string } | { unit: "day"; date: string } | { unit: "window" };

const RUNNING_LABELS = { month: "mês em andamento", day: "dia em andamento" } as const;

/**
 * "mês em andamento" or "dia em andamento" while the month or day is not over at `now`, else
 * null. A few days into a month, a change against the month before is noise, not news: the
 * screens show this neutral word instead of a red or green percentage.
 */
export function runningPeriodLabel(span: CalendarSpan, now: Date): string | null {
  if (span.unit === "month") {
    return brazilMonthOf(now) === span.month ? RUNNING_LABELS.month : null;
  }
  if (span.unit === "day") {
    return brazilDay(now) === span.date ? RUNNING_LABELS.day : null;
  }
  return null;
}

/** The support screen's presets: "Este mês" is a month, "Hoje" a day, the rest are windows. */
export function supportPeriodSpan(
  period: Pick<SupportPeriod, "preset" | "fromDate">,
): CalendarSpan {
  if (period.preset === "month") {
    return { unit: "month", month: period.fromDate.slice(0, 7) };
  }
  if (period.preset === "today") {
    return { unit: "day", date: period.fromDate };
  }
  return { unit: "window" };
}

/** The monthly report: a month in month mode, a window for a chosen range. */
export function reportPeriodSpan(period: Pick<ReportPeriod, "kind" | "month">): CalendarSpan {
  if (period.kind === "month" && period.month !== null) {
    return { unit: "month", month: period.month };
  }
  return { unit: "window" };
}

/** The monthly report's label, judged at the time its numbers were made (`generatedAt`). */
export function reportRunningLabel(
  period: Pick<ReportPeriod, "kind" | "month">,
  generatedAt: string,
): string | null {
  return runningPeriodLabel(reportPeriodSpan(period), new Date(generatedAt));
}

/**
 * The support screen's label. The report ends at the server clock while its period is open, so
 * `until` is the page's "now".
 */
export function supportRunningLabel(
  report: Pick<SupportPerformanceReport, "period" | "until">,
): string | null {
  return runningPeriodLabel(supportPeriodSpan(report.period), new Date(report.until));
}
