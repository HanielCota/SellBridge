import { describe, expect, it } from "vitest";
import { A4_SHEET, fitOnSheet, isA4Sheet, SHEET_MARGIN_IN_POINTS } from "./label-sheet";

const POINTS_PER_MM = 72 / 25.4;

describe("fitOnSheet", () => {
  it("grows a 10 x 15 cm label to the sheet's height, its shape kept and centred", () => {
    const label = { width: 100 * POINTS_PER_MM, height: 150 * POINTS_PER_MM };

    const placed = fitOnSheet(label);

    expect(placed.height).toBeCloseTo(A4_SHEET.height - 2 * SHEET_MARGIN_IN_POINTS);
    expect(placed.width / placed.height).toBeCloseTo(100 / 150);
    expect(placed.left).toBeCloseTo((A4_SHEET.width - placed.width) / 2);
    expect(placed.bottom).toBeCloseTo(SHEET_MARGIN_IN_POINTS);
  });

  it("fits a wide page by its width", () => {
    const placed = fitOnSheet({ width: 800, height: 400 });

    expect(placed.width).toBeCloseTo(A4_SHEET.width - 2 * SHEET_MARGIN_IN_POINTS);
    expect(placed.height).toBeCloseTo(placed.width / 2);
  });

  it("refuses a page without area", () => {
    expect(() => fitOnSheet({ width: 0, height: 400 })).toThrow(/no area/);
    expect(() => fitOnSheet({ width: Number.NaN, height: 400 })).toThrow(/no area/);
  });
});

describe("isA4Sheet", () => {
  it("takes an A4 page, and one a little off from rounding", () => {
    expect(isA4Sheet(A4_SHEET)).toBe(true);
    expect(isA4Sheet({ width: 595, height: 842 })).toBe(true);
  });

  it("does not take a Mercado Livre label or Letter paper", () => {
    expect(isA4Sheet({ width: 283, height: 425 })).toBe(false);
    expect(isA4Sheet({ width: 612, height: 792 })).toBe(false);
  });
});
