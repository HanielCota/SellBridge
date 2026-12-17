import { formatCents } from "@sellbridge/shared/money";
import { describe, expect, it } from "vitest";
import { centsComparison, countComparison } from "./revenue-comparison";

describe("centsComparison", () => {
  it("shows how much more came in than in the period before", () => {
    const text = centsComparison(19_383, 9782);

    expect(text).toBe(`+${formatCents(9601)} sobre o período anterior`);
  });

  it("shows how much less came in than in the period before", () => {
    const text = centsComparison(1000, 2500);

    expect(text).toBe(`−${formatCents(1500)} sobre o período anterior`);
  });

  it("says the amount is the same when nothing changed", () => {
    expect(centsComparison(0, 0)).toBe("igual ao período anterior");
  });

  it("refuses an amount that is not whole cents", () => {
    expect(() => centsComparison(10.5, 0)).toThrow(RangeError);
    expect(() => centsComparison(0, -1)).toThrow(RangeError);
    expect(() => centsComparison(Number.NaN, 0)).toThrow(RangeError);
  });
});

describe("countComparison", () => {
  it("shows the change in a count, grouping thousands", () => {
    expect(countComparison(1200, 0)).toBe("+1.200 sobre o período anterior");
    expect(countComparison(2, 5)).toBe("−3 sobre o período anterior");
    expect(countComparison(4, 4)).toBe("igual ao período anterior");
  });

  it("refuses a count that is not a whole non-negative number", () => {
    expect(() => countComparison(-1, 0)).toThrow(RangeError);
    expect(() => countComparison(1, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
