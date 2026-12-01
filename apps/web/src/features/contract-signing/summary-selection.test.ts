import { describe, expect, it } from "vitest";
import { areAllSummaryItemsConfirmed, confirmAllSummaryItems } from "./summary-selection";

const IDS = ["a", "b", "c"];

describe("areAllSummaryItemsConfirmed", () => {
  it("is on only when every point is ticked", () => {
    expect(areAllSummaryItemsConfirmed(IDS, new Set(IDS))).toBe(true);
    expect(areAllSummaryItemsConfirmed(IDS, new Set(["a", "b"]))).toBe(false);
    expect(areAllSummaryItemsConfirmed(IDS, new Set())).toBe(false);
  });

  it("turns off when one point is unticked after all were ticked", () => {
    const afterUntick = new Set(IDS);
    afterUntick.delete("b");
    expect(areAllSummaryItemsConfirmed(IDS, afterUntick)).toBe(false);
  });

  it("is off for a contract without points", () => {
    expect(areAllSummaryItemsConfirmed([], new Set())).toBe(false);
  });
});

describe("confirmAllSummaryItems", () => {
  it("ticks every point, leaving none out", () => {
    expect([...confirmAllSummaryItems(IDS, true)]).toEqual(IDS);
  });

  it("unticks every point", () => {
    expect(confirmAllSummaryItems(IDS, false).size).toBe(0);
  });
});
