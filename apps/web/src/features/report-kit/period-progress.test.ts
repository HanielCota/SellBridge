import { describe, expect, it } from "vitest";
import {
  reportPeriodSpan,
  reportRunningLabel,
  runningPeriodLabel,
  supportPeriodSpan,
  supportRunningLabel,
} from "./period-progress";

describe("running period label", () => {
  it("calls the current month in progress two days in", () => {
    const now = new Date("2026-12-03T06:48:00Z");

    const label = runningPeriodLabel({ unit: "month", month: "2026-12" }, now);

    expect(label).toBe("mês em andamento");
  });

  it("has no label for a month that is over", () => {
    const now = new Date("2026-12-03T06:48:00Z");

    const label = runningPeriodLabel({ unit: "month", month: "2026-11" }, now);

    expect(label).toBeNull();
  });

  it("reads the month in Brasília time, not UTC", () => {
    // 01:00 UTC on 1 December is still 30 November, 22:00 in Brasília.
    const now = new Date("2026-12-01T01:00:00Z");

    expect(runningPeriodLabel({ unit: "month", month: "2026-11" }, now)).toBe("mês em andamento");
    expect(runningPeriodLabel({ unit: "month", month: "2026-12" }, now)).toBeNull();
  });

  it("calls today in progress and yesterday over", () => {
    const now = new Date("2026-12-03T15:00:00Z");

    expect(runningPeriodLabel({ unit: "day", date: "2026-12-03" }, now)).toBe("dia em andamento");
    expect(runningPeriodLabel({ unit: "day", date: "2026-12-02" }, now)).toBeNull();
  });

  it("never labels a rolling window", () => {
    const now = new Date("2026-12-03T15:00:00Z");

    const label = runningPeriodLabel({ unit: "window" }, now);

    expect(label).toBeNull();
  });
});

describe("period spans", () => {
  it("reads the support screen's month and today presets as calendar periods", () => {
    expect(supportPeriodSpan({ preset: "month", fromDate: "2026-12-01" })).toEqual({
      unit: "month",
      month: "2026-12",
    });
    expect(supportPeriodSpan({ preset: "today", fromDate: "2026-12-03" })).toEqual({
      unit: "day",
      date: "2026-12-03",
    });
    expect(supportPeriodSpan({ preset: "30d", fromDate: "2026-11-04" })).toEqual({
      unit: "window",
    });
  });

  it("reads the monthly report's month mode as a month and a range as a window", () => {
    expect(reportPeriodSpan({ kind: "month", month: "2026-12" })).toEqual({
      unit: "month",
      month: "2026-12",
    });
    expect(reportPeriodSpan({ kind: "range", month: null })).toEqual({ unit: "window" });
  });
});

describe("monthly report label", () => {
  it("calls the month in progress when its numbers were made inside it", () => {
    const label = reportRunningLabel({ kind: "month", month: "2026-12" }, "2026-12-03T06:48:00Z");

    expect(label).toBe("mês em andamento");
  });

  it("has no label for a closed month kept after it ended", () => {
    const label = reportRunningLabel({ kind: "month", month: "2026-11" }, "2026-12-01T09:00:00Z");

    expect(label).toBeNull();
  });
});

describe("support screen label", () => {
  it("calls this month in progress at the time the report stops", () => {
    const report = {
      period: { preset: "month", fromDate: "2026-12-01", toDate: "2026-12-03", days: 3 },
      until: "2026-12-03T06:48:00.000Z",
    } as const;

    expect(supportRunningLabel(report)).toBe("mês em andamento");
  });

  it("has no label for the last 30 days", () => {
    const report = {
      period: { preset: "30d", fromDate: "2026-11-04", toDate: "2026-12-03", days: 30 },
      until: "2026-12-03T06:48:00.000Z",
    } as const;

    expect(supportRunningLabel(report)).toBeNull();
  });
});
