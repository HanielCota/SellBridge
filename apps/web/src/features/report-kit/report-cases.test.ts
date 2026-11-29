import { describe, expect, it } from "vitest";
import type { ReportCaseTab } from "./report-model";
import { openingCaseTab } from "./report-cases";

function tab(key: string, items: number, more = 0): ReportCaseTab {
  const cases = Array.from({ length: items }, (_, index) => ({
    id: `${key}-${index}`,
    title: `${key} ${index}`,
    detail: "",
    meta: null,
    href: null,
  }));
  return { key, label: key, items: cases, more };
}

describe("opening case tab", () => {
  it("opens on the first tab, left to right, that has cases", () => {
    expect(openingCaseTab([tab("no_cost", 0), tab("unpaid", 4), tab("cancelled", 11)])).toBe(
      "unpaid",
    );
  });

  it("counts cases left for the spreadsheet as cases", () => {
    expect(openingCaseTab([tab("no_cost", 0), tab("unpaid", 0, 3)])).toBe("unpaid");
  });

  it("falls back to the first tab when none has cases", () => {
    expect(openingCaseTab([tab("no_cost", 0), tab("unpaid", 0)])).toBe("no_cost");
  });

  it("opens on nothing when there are no tabs", () => {
    expect(openingCaseTab([])).toBe("");
  });
});
