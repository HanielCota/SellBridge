import type { ReportChart } from "./report-model";

/** From this many groups a bar chart truncates its names at half width, so it gets a full row. */
const WIDE_BAR_GROUPS = 4;

export interface ChartLayout {
  /** A short chart that fits beside the cases, as tall as they are. */
  readonly beside: ReportChart | null;
  /** Charts that read better across the whole width: a trend, or bars with many groups. */
  readonly wide: readonly ReportChart[];
  /** The rest, two per row. */
  readonly paired: readonly ReportChart[];
}

function isWide(chart: ReportChart): boolean {
  if (chart.kind === "trend") {
    return true;
  }
  return chart.kind === "grouped_bars" && chart.items.length >= WIDE_BAR_GROUPS;
}

/** Where each chart of the report goes, keeping the report's own order inside each place. */
export function arrangeCharts(charts: readonly ReportChart[]): ChartLayout {
  const beside = charts.find((chart) => chart.kind === "split") ?? null;
  const rest = charts.filter((chart) => chart !== beside);
  return {
    beside,
    wide: rest.filter((chart) => isWide(chart)),
    paired: rest.filter((chart) => !isWide(chart)),
  };
}
