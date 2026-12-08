import { describe, expect, it } from "vitest";
import { formatAiCost, totalAiCost } from "./listing-ai-cost-format";

describe("formatAiCost", () => {
  it("shows a dash when nothing was measured", () => {
    expect(formatAiCost(0, false)).toBe("—");
  });

  it("shows dollars from nano-dollars", () => {
    expect(formatAiCost(1_500_000_000, true)).toBe("US$ 1,50");
  });

  it("shows a floor instead of rounding a tiny cost to zero", () => {
    expect(formatAiCost(10, true)).toBe("< US$ 0,0001");
  });

  it("shows a dash for a value that is not a number", () => {
    expect(formatAiCost(Number.NaN, true)).toBe("—");
  });
});

describe("totalAiCost", () => {
  it("adds text and photo costs and the requests of every reseller", () => {
    const rows = [
      {
        descriptionCostUsdNanos: 100,
        imageCostUsdNanos: 50,
        measuredRequests: 2,
        unmeasuredRequests: 0,
      },
      {
        descriptionCostUsdNanos: 25,
        imageCostUsdNanos: 0,
        measuredRequests: 1,
        unmeasuredRequests: 3,
      },
    ];

    const total = totalAiCost(rows);

    expect(total).toEqual({ totalUsdNanos: 175, measuredRequests: 3, unmeasuredRequests: 3 });
  });

  it("is zero with no resellers", () => {
    expect(totalAiCost([])).toEqual({
      totalUsdNanos: 0,
      measuredRequests: 0,
      unmeasuredRequests: 0,
    });
  });
});
