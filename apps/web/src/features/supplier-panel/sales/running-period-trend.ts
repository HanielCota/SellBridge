import type { TrendTagParts } from "@/features/reports/trend-tone";

/** The previous period's figure, said next to the change: "antes: R$ 3.096". */
export function beforeText(before: string, running: boolean): string {
  return running ? `antes, nos mesmos dias: ${before}` : `antes: ${before}`;
}

/**
 * A period still running is not over: a drop so far is told in words and arrow, but not in red,
 * since the days left can still turn it (no alarm without a reason).
 */
export function runningPeriodTrend(
  parts: TrendTagParts | null,
  running: boolean,
): TrendTagParts | null {
  if (parts === null || parts.tone !== "bad") {
    return parts;
  }
  return running ? { ...parts, tone: "neutral" } : parts;
}
