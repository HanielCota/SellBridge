import { describe, expect, it } from "vitest";
import { freeSalesStanding } from "./platform-revenue.ts";

describe("freeSalesStanding", () => {
  it("leaves a reseller below 15 free sales out", () => {
    expect(freeSalesStanding(14)).toBeNull();
  });

  it("calls a reseller near the limit from 15 to 19 free sales", () => {
    expect([15, 19].map(freeSalesStanding)).toEqual(["near", "near"]);
  });

  it("calls the limit reached at 20 free sales", () => {
    expect(freeSalesStanding(20)).toBe("reached");
  });

  it("refuses a negative or fractional count", () => {
    expect(() => freeSalesStanding(-1)).toThrow(RangeError);
    expect(() => freeSalesStanding(1.5)).toThrow(RangeError);
  });
});
