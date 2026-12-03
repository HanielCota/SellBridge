import { describe, expect, it } from "vitest";
import { indicatorTone, rateMeter } from "./indicator-view";
import type { ReportMetricRow } from "./report-model";

function row(overrides: Partial<ReportMetricRow>): ReportMetricRow {
  return {
    kind: "metric",
    label: "Cancelados",
    base: null,
    count: null,
    countFormat: "count",
    rate: null,
    rateFormat: "rate",
    previous: null,
    target: null,
    sense: "lower_is_better",
    indent: false,
    ...overrides,
  };
}

describe("indicator tone", () => {
  it("is good inside the goal even when the rate got worse", () => {
    const returned = row({ rate: 0.108, previous: 0.05, target: { value: 0.12, kind: "max" } });
    expect(indicatorTone(returned)).toBe("good");
  });

  it("is bad past the goal", () => {
    const cancelled = row({ rate: 0.133, previous: 0.2, target: { value: 0.1, kind: "max" } });
    expect(indicatorTone(cancelled)).toBe("bad");
  });

  it("follows the change when there is no goal", () => {
    const sales = row({ count: 59, previous: 64, sense: "higher_is_better" });
    expect(indicatorTone(sales)).toBe("bad");
  });

  it("is neutral with nothing to compare", () => {
    expect(indicatorTone(row({ count: 4 }))).toBe("neutral");
  });

  it("is neutral for a drop while the period still runs", () => {
    const resolved = row({ count: 0, previous: 5, sense: "higher_is_better" });

    expect(indicatorTone(resolved, true)).toBe("neutral");
  });

  it("still follows the goal while the period runs", () => {
    const onTime = row({ rate: 0.333, previous: 1, target: { value: 0.9, kind: "min" } });

    expect(indicatorTone(onTime, true)).toBe("bad");
  });
});

describe("rate meter", () => {
  it("places the rate and the goal on the same scale", () => {
    const meter = rateMeter(0.133, 0.1);
    expect(meter.fill).toBeCloseTo(0.8);
    expect(meter.goal).toBeCloseTo(0.6);
  });

  it("does not fill the meter for a tiny rate", () => {
    const meter = rateMeter(0.01, null);
    expect(meter.fill).toBeCloseTo(0.1);
    expect(meter.goal).toBeNull();
  });
});
