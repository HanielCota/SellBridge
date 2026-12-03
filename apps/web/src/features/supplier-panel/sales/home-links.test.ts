import { describe, expect, test } from "vitest";
import { PARCEL_STAGE_TABS, salesMonthOf } from "./home-links";

describe("salesMonthOf", () => {
  test("keeps the year and month of the series date", () => {
    const month = salesMonthOf("2026-11-01");

    expect(month).toBe("2026-11");
  });

  test("throws when the date is not a calendar month", () => {
    const invalidDate = "2026-13-01";

    expect(() => salesMonthOf(invalidDate)).toThrow("Unexpected month date: 2026-13-01");
  });
});

describe("PARCEL_STAGE_TABS", () => {
  test("opens the picking step on the to-do tab that holds all its statuses", () => {
    expect(PARCEL_STAGE_TABS.preparing).toBe("todo");
  });
});
