import type { ReportChart } from "./report-model";

/** From this many groups a bar chart truncates its names at half width, so it gets a full row. */
const WIDE_BAR_GROUPS = 4;

export interface ChartLayout {
  /** A short bar chart that fits beside the cases, as tall as they are. */
  readonly beside: ReportChart | null;
  /** Charts that read better across the whole width: a trend, or bars with many groups. */
  readonly wide: readonly ReportChart[];
  /** The calendar on two thirds of a row, with a split chart on the last third when there is one. */
  readonly calendar: { readonly main: ReportChart; readonly side: ReportChart | null } | null;
  /** The rest, two per row. */
  readonly paired: readonly ReportChart[];
}

function isWide(chart: ReportChart): boolean {
  if (chart.kind === "trend") {
    return true;
  }
  return chart.kind === "grouped_bars" && chart.items.length >= WIDE_BAR_GROUPS;
}

function calendarRow(charts: readonly ReportChart[]): ChartLayout["calendar"] {
  const main = charts.find((chart) => chart.kind === "calendar");
  if (main === undefined) {
    return null;
  }
  return { main, side: charts.find((chart) => chart.kind === "split") ?? null };
}

/** Where each chart of the report goes, keeping the report's own order inside each place. */
export function arrangeCharts(charts: readonly ReportChart[]): ChartLayout {
  const beside =
    charts.find((chart) => chart.kind === "grouped_bars" && !isWide(chart)) ??
    charts.find((chart) => chart.kind === "split") ??
    null;
  const afterBeside = charts.filter((chart) => chart !== beside);
  const calendar = calendarRow(afterBeside);
  const rest = afterBeside.filter((chart) => chart !== calendar?.main && chart !== calendar?.side);
  return {
    beside,
    wide: rest.filter((chart) => isWide(chart)),
    calendar,
    paired: rest.filter((chart) => !isWide(chart)),
  };
}
