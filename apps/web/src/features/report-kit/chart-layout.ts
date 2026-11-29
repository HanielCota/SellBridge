import type { ReportChart } from "./report-model";

/** From this many groups a bar chart is the report's lead: it gets the wider side of the top row. */
const LEAD_BAR_GROUPS = 4;

/** A row with a main chart on the wider side and, when there is one, a companion beside it. */
export interface ChartRow {
  readonly main: ReportChart;
  readonly side: ReportChart | null;
}

export interface ChartLayout {
  /** The top row: the many-bar chart (best sellers) with the trend beside it. */
  readonly lead: ChartRow | null;
  /** Bar charts and trends left over, each across the whole width. */
  readonly wide: readonly ReportChart[];
  /** The calendar on two thirds of a row, with a split chart on the last third. */
  readonly calendar: ChartRow | null;
  /** The rest, two per row. */
  readonly paired: readonly ReportChart[];
}

function isLeadBars(chart: ReportChart): boolean {
  return chart.kind === "grouped_bars" && chart.items.length >= LEAD_BAR_GROUPS;
}

function isWide(chart: ReportChart): boolean {
  return chart.kind === "grouped_bars" || chart.kind === "trend";
}

function rowOf(main: ReportChart | undefined, side: ReportChart | undefined): ChartRow | null {
  if (main === undefined) {
    return side === undefined ? null : { main: side, side: null };
  }
  return { main, side: side ?? null };
}

/** Where each chart of the report goes, keeping the report's own order inside each place. */
export function arrangeCharts(charts: readonly ReportChart[]): ChartLayout {
  const lead = rowOf(
    charts.find((chart) => isLeadBars(chart)),
    charts.find((chart) => chart.kind === "trend"),
  );
  const afterLead = charts.filter((chart) => chart !== lead?.main && chart !== lead?.side);
  const calendarMain = afterLead.find((chart) => chart.kind === "calendar");
  const calendar =
    calendarMain === undefined
      ? null
      : { main: calendarMain, side: afterLead.find((chart) => chart.kind === "split") ?? null };
  const rest = afterLead.filter((chart) => chart !== calendar?.main && chart !== calendar?.side);
  return {
    lead,
    wide: rest.filter((chart) => isWide(chart)),
    calendar,
    paired: rest.filter((chart) => !isWide(chart)),
  };
}
