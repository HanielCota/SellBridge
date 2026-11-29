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
const HEATMAP: ReportChart = {
  kind: "heatmap",
  note: null,
  heatmap: {
    title: "Quando você vende",
    rowLabels: [],
    columnLabels: [],
    cells: [],
    unit: "vendas",
  },
};

function titles(charts: readonly ReportChart[]): string[] {
  return charts.map((chart) => (chart.kind === "heatmap" ? chart.heatmap.title : chart.title));
}

describe("arrange charts", () => {
  it("puts the split chart beside the cases", () => {
    expect(arrangeCharts([TREND, SPLIT, HEATMAP]).beside).toBe(SPLIT);
  });

  it("stretches the trend and the bars with many groups, in the report's order", () => {
    const layout = arrangeCharts([bars("Por loja", 1), TREND, SPLIT, bars("Produtos", 5), HEATMAP]);

    expect(titles(layout.wide)).toEqual(["Lucro mês a mês", "Produtos"]);
    expect(titles(layout.paired)).toEqual(["Por loja", "Quando você vende"]);
  });

  it("leaves nothing beside the cases when no chart is short enough", () => {
    const layout = arrangeCharts([TREND, HEATMAP]);

    expect(layout.beside).toBeNull();
    expect(titles(layout.paired)).toEqual(["Quando você vende"]);
  });
});
