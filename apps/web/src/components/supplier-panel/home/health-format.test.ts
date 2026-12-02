import {
  HEALTH_METRIC_DEFINITIONS,
  type HealthMetric,
} from "@sellbridge/shared/supplier-panel-health";
import { describe, expect, it } from "vitest";
import {
  formatHealthTarget,
  formatHealthValue,
  healthDelta,
  homeMetricValue,
  metricGoalLabel,
  sampleNote,
} from "./health-format";

function metric(overrides: Partial<HealthMetric> & Pick<HealthMetric, "key">): HealthMetric {
  return {
    definition: HEALTH_METRIC_DEFINITIONS[overrides.key],
    value: 0.9,
    sample: 20,
    level: "green",
    previousValue: null,
    trend: null,
    forecast: { kind: "steady" },
    ...overrides,
  };
}

describe("health formatting", () => {
  it("writes the target beside the value with its direction", () => {
    expect(formatHealthTarget(HEALTH_METRIC_DEFINITIONS.dispatch_on_time)).toBe("meta ≥ 90%");
    expect(formatHealthTarget(HEALTH_METRIC_DEFINITIONS.supplier_cancellations)).toBe("meta ≤ 2%");
    expect(formatHealthTarget(HEALTH_METRIC_DEFINITIONS.average_rating)).toBe("meta ≥ 4,0");
  });

  it("formats shares and stars, and says when there is no data", () => {
    expect(formatHealthValue(HEALTH_METRIC_DEFINITIONS.accept_on_time, 0.925)).toBe("92,5%");
    expect(formatHealthValue(HEALTH_METRIC_DEFINITIONS.average_rating, 4.25)).toBe("4,3");
    expect(formatHealthValue(HEALTH_METRIC_DEFINITIONS.average_rating, null)).toBe("Sem dados");
  });

  it("points the arrow up for fewer cancellations", () => {
    const delta = healthDelta(
      metric({ key: "supplier_cancellations", value: 0.01, previousValue: 0.035, trend: "better" }),
    );
    expect(delta).toEqual({ direction: "up", label: "2,5 p.p." });
  });

  it("reads a worse rating in stars and a flat trend with its small amount", () => {
    expect(
      healthDelta(metric({ key: "average_rating", value: 4, previousValue: 4.5, trend: "worse" })),
    ).toEqual({ direction: "down", label: "0,5 estrela" });
    expect(
      healthDelta(
        metric({ key: "accept_on_time", value: 0.95, previousValue: 0.951, trend: "flat" }),
      ),
    ).toEqual({ direction: "flat", label: "0,1 p.p." });
    expect(healthDelta(metric({ key: "accept_on_time" }))).toBeNull();
  });

  it("says how much of the sample is still missing", () => {
    expect(sampleNote(metric({ key: "dispatch_on_time", sample: 4 }))).toBe(
      "4 de 10 pedidos para medir",
    );
    expect(sampleNote(metric({ key: "average_rating", sample: 2 }))).toBe(
      "2 de 10 avaliações para medir",
    );
  });
});

describe("homeMetricValue", () => {
  it("keeps a measured value as it is", () => {
    const text = homeMetricValue(metric({ key: "dispatch_on_time", value: 0.925 }));

    expect(text).toBe("92,5%");
  });

  it("shows what happened when there are too few orders to judge", () => {
    const text = homeMetricValue(
      metric({ key: "accept_on_time", value: 1, sample: 3, level: "insufficient" }),
    );

    expect(text).toBe("100%");
  });

  it("shows zero percent cancelled when there is no order", () => {
    const text = homeMetricValue(
      metric({ key: "supplier_cancellations", value: null, sample: 0, level: "insufficient" }),
    );

    expect(text).toBe("0%");
  });

  it("says there are no orders yet instead of zero percent on time when there is no order", () => {
    const text = homeMetricValue(
      metric({ key: "accept_on_time", value: null, sample: 0, level: "insufficient" }),
    );

    expect(text).toBe("Sem pedidos");
  });

  it("says there are no reviews yet when there is no review", () => {
    const text = homeMetricValue(
      metric({ key: "average_rating", value: null, sample: 0, level: "insufficient" }),
    );

    expect(text).toBe("Sem avaliações");
  });
});

describe("metricGoalLabel", () => {
  it("says the goal in words for a share that should be high", () => {
    expect(metricGoalLabel(metric({ key: "dispatch_on_time" }).definition)).toBe(
      "meta 90% ou mais",
    );
  });

  it("says the goal in words for a share that should stay low", () => {
    expect(metricGoalLabel(metric({ key: "supplier_cancellations" }).definition)).toBe(
      "meta até 2%",
    );
  });
});
