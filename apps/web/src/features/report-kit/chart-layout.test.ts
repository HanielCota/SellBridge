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

  it("puts the calendar on its own row and the store bars beside the split", () => {
    const stores = bars("Por loja", 1);
    const layout = arrangeCharts([stores, TREND, SPLIT, CALENDAR, bars("Produtos", 5)]);

    expect(layout.calendar).toBe(CALENDAR);
    expect(layout.companion).toEqual({ main: stores, side: SPLIT });
    expect(layout.wide).toEqual([]);
    expect(layout.paired).toEqual([]);
  });

  it("stretches the bar charts left after the companion across the whole width", () => {
    const layout = arrangeCharts([bars("A", 1), bars("B", 2), TREND, bars("Produtos", 5), HEATMAP]);

    expect(layout.companion).toMatchObject({ main: { title: "A" }, side: null });
    expect(titles(layout.wide)).toEqual(["B"]);
    expect(titles(layout.paired)).toEqual(["Horários"]);
  });

  it("leads with the trend alone when no bar chart has many groups", () => {
    const layout = arrangeCharts([bars("Por loja", 2), TREND]);

    expect(layout.lead).toEqual({ main: TREND, side: null });
  });

  it("has no lead, calendar or companion when the report has none of them", () => {
    const layout = arrangeCharts([HEATMAP]);

    expect(layout.lead).toBeNull();
    expect(layout.calendar).toBeNull();
    expect(layout.companion).toBeNull();
    expect(titles(layout.paired)).toEqual(["Horários"]);
  });
});
