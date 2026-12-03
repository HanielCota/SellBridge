import { describe, expect, it } from "vitest";
import { recentSalesText, unitsSoldText } from "./product-heat-text";

describe("recentSalesText", () => {
  it("says nothing with no sale, the tag already does", () => {
    expect(recentSalesText(0)).toBeNull();
  });

  it("uses the singular for one piece", () => {
    expect(recentSalesText(1)).toBe("1 peça vendida em 30 dias");
  });

  it("uses the plural and the Brazilian thousands mark", () => {
    expect(recentSalesText(1_250)).toBe("1.250 peças vendidas em 30 dias");
  });

  it("counts two pieces of one order as pieces, not as two sales", () => {
    expect(recentSalesText(2)).toBe("2 peças vendidas em 30 dias");
  });
});

describe("unitsSoldText", () => {
  it("keeps zero for cards that always show the figure", () => {
    expect(unitsSoldText(0)).toBe("0 peças vendidas em 30 dias");
  });
});
