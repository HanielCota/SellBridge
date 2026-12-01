import { describe, expect, it } from "vitest";
import {
  bucketColumns,
  heatmapPeak,
  monthColumns,
  responseSentence,
  topicBars,
} from "./admin-report-view";

describe("topicBars", () => {
  it("puts the busiest topic first and scales both periods to the longest bar", () => {
    const bars = topicBars([
      { label: "Minha conta", current: 5, previous: 10 },
      { label: "Pedido ou entrega", current: 8, previous: 8 },
    ]);

    expect(bars.map((bar) => bar.label)).toEqual(["Pedido ou entrega", "Minha conta"]);
    expect(bars[1]).toMatchObject({
      currentWidth: 50,
      previousWidth: 100,
      change: -5,
      tone: "down",
    });
    expect(bars[0]?.tone).toBe("same");
  });

  it("calls a topic with nothing before new, not up", () => {
    const [bar] = topicBars([{ label: "Outro assunto", current: 1, previous: 0 }]);

    expect(bar?.tone).toBe("new");
  });
});

describe("monthColumns", () => {
  it("keeps a month without tickets empty instead of zero", () => {
    const chart = monthColumns([
      { month: "2026-09", value: null },
      { month: "2026-10", value: 0.75 },
    ]);

    expect(chart.bars).toEqual([
      { label: "set", value: null, height: 0 },
      { label: "out", value: 0.75, height: 75 },
    ]);
  });
});

describe("bucketColumns", () => {
  it("draws the counts on a round axis from zero", () => {
    const chart = bucketColumns([
      { label: "até 1 h", count: 36 },
      { label: "1–4 h", count: 0 },
    ]);

    expect(chart.axis.ticks).toEqual([0, 10, 20, 30, 40]);
    expect(chart.bars[0]?.height).toBe(90);
  });
});

describe("responseSentence", () => {
  it("says the median and the 90th percentile", () => {
    expect(responseSentence("56 min", "2 h")).toBe(
      "Metade respondida em até 56 min; 9 em cada 10 em até 2 h.",
    );
  });

  it("says nothing without answered tickets", () => {
    expect(responseSentence(null, null)).toBeNull();
  });
});

describe("heatmapPeak", () => {
  const heatmap = {
    title: "Quando chega",
    rowLabels: ["Sáb", "Dom"],
    columnLabels: ["8–10h", "Fora do horário"],
    cells: [
      [2, 1],
      [0, 5],
    ],
    unit: "chamados",
  };

  it("names the busiest day and hour band", () => {
    expect(heatmapPeak(heatmap)).toBe("Domingo fora do horário é quando mais chega: 5 chamados.");
  });

  it("says nothing for an empty period", () => {
    expect(
      heatmapPeak({
        ...heatmap,
        cells: [
          [0, 0],
          [0, 0],
        ],
      }),
    ).toBeNull();
  });
});
