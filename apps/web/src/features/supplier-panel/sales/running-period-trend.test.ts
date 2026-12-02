import { describe, expect, it } from "vitest";
import type { TrendTagParts } from "@/features/reports/trend-tone";
import { beforeText, runningPeriodTrend } from "./running-period-trend";

const DROP: TrendTagParts = { direction: "down", tone: "bad", word: "Caiu", amount: "3%" };

describe("runningPeriodTrend", () => {
  it("shows a drop of a month still running without the red alarm", () => {
    expect(runningPeriodTrend(DROP, true)?.tone).toBe("neutral");
  });

  it("keeps the red for a drop of a period already over", () => {
    expect(runningPeriodTrend(DROP, false)?.tone).toBe("bad");
  });

  it("keeps good news green while the period runs", () => {
    const rise: TrendTagParts = { ...DROP, direction: "up", tone: "good", word: "Subiu" };

    expect(runningPeriodTrend(rise, true)?.tone).toBe("good");
  });
});

describe("beforeText", () => {
  it("names the same days while the period runs", () => {
    expect(beforeText("R$ 3.096", true)).toBe("antes, nos mesmos dias: R$ 3.096");
  });

  it("gives the previous figure alone once the period is over", () => {
    expect(beforeText("43", false)).toBe("antes: 43");
  });
});
