import { describe, expect, it } from "vitest";
import { calendarWeeks } from "./calendar-weeks";

describe("calendar weeks", () => {
  it("starts the first week on Monday with blanks before the first day", () => {
    // 1 November 2026 is a Sunday.
    const [firstWeek] = calendarWeeks("2026-11-01", "2026-11-30");

    expect(firstWeek).toEqual([null, null, null, null, null, null, "2026-11-01"]);
  });

  it("covers every day of the month and fills the last week with blanks", () => {
    const weeks = calendarWeeks("2026-11-01", "2026-11-30");
    const days = weeks.flat().filter((day) => day !== null);

    expect(days).toHaveLength(30);
    expect(days.at(-1)).toBe("2026-11-30");
    expect(weeks.at(-1)).toEqual(["2026-11-30", null, null, null, null, null, null]);
  });

  it("draws one day when the period is a single day", () => {
    expect(calendarWeeks("2026-11-04", "2026-11-04")).toEqual([
      [null, null, "2026-11-04", null, null, null, null],
    ]);
  });

  it("throws on a date it cannot read", () => {
    expect(() => calendarWeeks("29/11/2026", "2026-11-30")).toThrow(RangeError);
  });
});
