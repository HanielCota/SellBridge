import { reportChange, targetStatus, type ChangeTone } from "./report-format";
import type { ReportMetricRow } from "./report-model";

/** Room left past the larger of the value and the goal, so neither sits on the meter's end. */
const METER_HEADROOM = 1.25;
/** A rate meter never spans less than this, so 1% does not fill it. */
const MIN_METER_SPAN = 0.1;

/** The value a row is judged by: the rate when there is one, else the count. */
export function judgedValue(row: ReportMetricRow): number | null {
  return row.rate ?? row.count;
}

/**
 * Good, bad or neutral at a glance: a goal decides when the row has one (a worse month still in
 * the goal is fine), else whether it moved the right way since the previous period. While the
 * period still runs (`periodRunning`) the change is not a verdict yet: neutral.
 */
export function indicatorTone(row: ReportMetricRow, periodRunning = false): ChangeTone {
  const value = judgedValue(row);
  const goal = targetStatus(value, row.target);
  if (goal !== null) {
    return goal.met ? "good" : "bad";
  }
  if (periodRunning) {
    return "neutral";
  }
  const format = row.rate === null ? row.countFormat : row.rateFormat;
  return reportChange(value, row.previous, format, row.sense)?.tone ?? "neutral";
}

/** Where a rate and its goal fall on a meter, as shares of its width (0 to 1). */
export function rateMeter(
  rate: number,
  goal: number | null,
): { fill: number; goal: number | null } {
  const span = Math.max(MIN_METER_SPAN, Math.max(rate, goal ?? 0) * METER_HEADROOM);
  return {
    fill: Math.min(1, Math.max(0, rate / span)),
    goal: goal === null ? null : Math.min(1, goal / span),
  };
}
