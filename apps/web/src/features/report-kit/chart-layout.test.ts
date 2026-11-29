import { describe, expect, it } from "vitest";
import { arrangeCharts } from "./chart-layout";
import type { ReportChart } from "./report-model";

function bars(title: string, groups: number): ReportChart {
  const items = Array.from({ length: groups }, (_, index) => ({
    label: `${title} ${index}`,
    current: index,
    previous: index,
  }));
  return { kind: "grouped_bars", title, note: null, format: "cents", items };
}

const TREND: ReportChart = {
  kind: "trend",
  title: "Lucro mês a mês",
  note: null,
  format: "cents",
  target: null,
  points: [],
};
const SPLIT: ReportChart = { kind: "split", title: "Vendas e cancelados", note: null, rows: [] };
const CALENDAR: ReportChart = {
  kind: "calendar",
  title: "Vendas por dia",
  note: null,
  fromDate: "2026-11-01",
  toDate: "2026-11-30",
  days: [],
};
const HEATMAP: ReportChart = {
  kind: "heatmap",
  note: null,
  heatmap: { title: "Horários", rowLabels: [], columnLabels: [], cells: [], unit: "chamados" },
};

function titles(charts: readonly ReportChart[]): string[] {
  return charts.map((chart) => (chart.kind === "heatmap" ? chart.heatmap.title : chart.title));
}

describe("arrange charts", () => {
  it("puts a short bar chart beside the cases", () => {
    const layout = arrangeCharts([bars("Por loja", 2), TREND, SPLIT, CALENDAR]);

    expect(layout.beside).toMatchObject({ title: "Por loja" });
  });

  it("falls back to the split chart beside the cases when no bar chart is short", () => {
    expect(arrangeCharts([TREND, SPLIT, HEATMAP]).beside).toBe(SPLIT);
  });

  it("stretches the trend and the bars with many groups, in the report's order", () => {
    const layout = arrangeCharts([bars("Por loja", 1), TREND, bars("Produtos", 5), HEATMAP]);

    expect(titles(layout.wide)).toEqual(["Lucro mês a mês", "Produtos"]);
    expect(titles(layout.paired)).toEqual(["Horários"]);
  });

  it("sets the calendar beside the split chart and leaves them out of the pairs", () => {
    const layout = arrangeCharts([bars("Por loja", 1), TREND, SPLIT, CALENDAR, HEATMAP]);

    expect(layout.calendar).toEqual({ main: CALENDAR, side: SPLIT });
    expect(titles(layout.paired)).toEqual(["Horários"]);
  });

  it("leaves nothing beside the cases when no chart is short enough", () => {
    const layout = arrangeCharts([TREND, HEATMAP]);

    expect(layout.beside).toBeNull();
    expect(layout.calendar).toBeNull();
  });
});
