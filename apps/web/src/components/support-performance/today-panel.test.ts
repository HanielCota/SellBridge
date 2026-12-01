import { describe, expect, it } from "vitest";
import { showsPeopleOfTheDay } from "./today-panel";

describe("showsPeopleOfTheDay", () => {
  it("shows who did what when the period is the day itself", () => {
    const shown = showsPeopleOfTheDay({
      period: { preset: "today", fromDate: "2026-11-30", toDate: "2026-11-30", days: 1 },
    });

    expect(shown).toBe(true);
  });

  it("hides the period's people table under today inside a longer period", () => {
    const shown = showsPeopleOfTheDay({
      period: { preset: "month", fromDate: "2026-11-01", toDate: "2026-11-30", days: 30 },
    });

    expect(shown).toBe(false);
  });
});
