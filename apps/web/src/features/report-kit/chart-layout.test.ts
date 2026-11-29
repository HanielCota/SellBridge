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
  it("leads with the many-bar chart and the trend beside it", () => {
    const products = bars("Produtos", 5);
    const layout = arrangeCharts([bars("Por loja", 1), TREND, SPLIT, CALENDAR, products]);

    expect(layout.lead).toEqual({ main: products, side: TREND });
  });

  it("stretches the bar charts left over across the whole width", () => {
    const layout = arrangeCharts([bars("Por loja", 1), TREND, bars("Produtos", 5), HEATMAP]);

    expect(titles(layout.wide)).toEqual(["Por loja"]);
    expect(titles(layout.paired)).toEqual(["Horários"]);
  });

  it("sets the calendar beside the split chart and leaves them out of the pairs", () => {
    const layout = arrangeCharts([TREND, SPLIT, CALENDAR, HEATMAP]);

    expect(layout.calendar).toEqual({ main: CALENDAR, side: SPLIT });
    expect(titles(layout.paired)).toEqual(["Horários"]);
  });

  it("leads with the trend alone when no bar chart has many groups", () => {
    const layout = arrangeCharts([bars("Por loja", 2), TREND]);

    expect(layout.lead).toEqual({ main: TREND, side: null });
    expect(titles(layout.wide)).toEqual(["Por loja"]);
  });

  it("has no lead row when the report has neither", () => {
    const layout = arrangeCharts([SPLIT, HEATMAP]);

    expect(layout.lead).toBeNull();
    expect(layout.calendar).toBeNull();
    expect(titles(layout.paired)).toEqual(["Vendas e cancelados", "Horários"]);
  });
});
