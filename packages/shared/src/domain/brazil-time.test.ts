import { describe, expect, it } from "vitest";
import { brazilDay, brazilianDate, brazilMidnight } from "./brazil-time.ts";

describe("brazilDay", () => {
  it("keeps the previous day one second before midnight in São Paulo", () => {
    const lastSecond = new Date("2026-10-10T02:59:59Z");

    const day = brazilDay(lastSecond);

    expect(day).toBe("2026-10-09");
  });

  it("starts the new day at midnight in São Paulo", () => {
    const midnight = new Date("2026-10-10T03:00:00Z");

    const day = brazilDay(midnight);

    expect(day).toBe("2026-10-10");
  });

  it("reads a UTC date that is still the previous day in Brazil", () => {
    const newYearInUtc = new Date("2027-01-01T01:30:00Z");

    const day = brazilDay(newYearInUtc);

    expect(day).toBe("2026-12-31");
  });

  it("throws a RangeError for an invalid date", () => {
    const invalid = new Date("not a date");

    expect(() => brazilDay(invalid)).toThrow(RangeError);
  });
});

describe("brazilMidnight", () => {
  it("starts a calendar day at 03:00 UTC", () => {
    expect(brazilMidnight("2026-10-10").toISOString()).toBe("2026-10-10T03:00:00.000Z");
  });

  it("gives an invalid date for a day that is not a date", () => {
    expect(Number.isNaN(brazilMidnight("not-a-day").getTime())).toBe(true);
  });
});

describe("brazilianDate", () => {
  it("writes a calendar day as day, month and year", () => {
    expect(brazilianDate("2026-10-01")).toBe("01/10/2026");
  });
});
