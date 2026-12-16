import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ReportBarItem } from "@/features/report-kit/report-model";
import { GroupedBarsChart } from "./bar-charts";

function renderBars(items: ReportBarItem[], emptyMessage?: string) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <GroupedBarsChart
        chart={{
          kind: "grouped_bars",
          title: "Mais vendidos",
          format: "count",
          note: null,
          items,
          emptyMessage,
        }}
        showValues
      />
    </TooltipProvider>,
  );
}

describe("grouped report bars", () => {
  it("replaces empty charts with the report message or a fallback for older snapshots", () => {
    const markup = renderBars([], "Nenhuma venda neste período.");
    expect(markup).toContain("Nenhuma venda neste período.");
    expect(markup).not.toContain('role="img"');
    expect(renderBars([])).toContain("Não há dados para comparar");
  });

  it("names the chart and describes both periods for every product", () => {
    const first = { label: "Caneca", current: 4, previous: 2 };
    const second = { label: "Copo", current: 3, previous: 0 };
    const label = 'aria-label="Mais vendidos: Caneca: 4 (antes 2)';
    expect(renderBars([first])).toContain(`${label}"`);
    expect(renderBars([first, second])).toContain(`${label}; Copo: 3 (antes 0)"`);
  });
});
