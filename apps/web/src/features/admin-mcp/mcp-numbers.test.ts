import { describe, expect, it } from "vitest";
import type { ReportIndicatorRow } from "@/features/report-kit/report-model";
import { numbersPeriodInputSchema, presentReportFigures, reportSearchOf } from "./mcp-numbers";

describe("numbersPeriodInputSchema", () => {
  it("accepts a month and a range of days", () => {
    expect(numbersPeriodInputSchema.safeParse({ month: "2026-11" }).success).toBe(true);
    expect(
      numbersPeriodInputSchema.safeParse({ from: "2026-11-01", to: "2026-11-15" }).success,
    ).toBe(true);
  });

  it("refuses month 13 and a day that is not a date", () => {
    expect(numbersPeriodInputSchema.safeParse({ month: "2026-13" }).success).toBe(false);
    expect(numbersPeriodInputSchema.safeParse({ from: "15/11/2026" }).success).toBe(false);
  });

  it("maps to the report pages' own search words", () => {
    expect(reportSearchOf({ month: "2026-11" })).toEqual({
      mes: "2026-11",
      de: undefined,
      ate: undefined,
    });
  });
});

describe("presentReportFigures", () => {
  it("keeps the labelled figures and drops the group headings", () => {
    const rows: ReportIndicatorRow[] = [
      { kind: "group", label: "Chamados", note: null },
      {
        kind: "metric",
        label: "Abertos",
        base: null,
        count: 42,
        countFormat: "count",
        rate: null,
        rateFormat: "rate",
        previous: 40,
        target: null,
        sense: "neutral",
        indent: false,
      },
    ];

    expect(presentReportFigures(rows)).toEqual([
      {
        label: "Abertos",
        count: 42,
        countFormat: "count",
        rate: null,
        rateFormat: "rate",
        base: null,
        previous: 40,
      },
    ]);
  });
});
