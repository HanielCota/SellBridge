import { describe, expect, it } from "vitest";
import { countUpValue, easeOutCubic } from "./count-up";

describe("countUpValue", () => {
  it("starts at the old number and ends exactly at the new one", () => {
    expect(countUpValue(100, 250, 0)).toBe(100);
    expect(countUpValue(100, 250, 1)).toBe(250);
  });

  it("keeps whole numbers whole on the way", () => {
    expect(Number.isInteger(countUpValue(1001, 1999, 0.37))).toBe(true);
  });

  it("counts down as well as up", () => {
    expect(countUpValue(250, 100, 1)).toBe(100);
  });
});

describe("easeOutCubic", () => {
  it("stays inside 0 and 1 for any progress", () => {
    expect(easeOutCubic(-1)).toBe(0);
    expect(easeOutCubic(2)).toBe(1);
  });
});
