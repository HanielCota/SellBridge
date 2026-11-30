import { describe, expect, it } from "vitest";
import { pageItems, parsePageInput, type PageItem } from "./page-items";

function labels(items: PageItem[]): string[] {
  return items.map((item) => (item.kind === "page" ? String(item.page) : "…"));
}

describe("pageItems", () => {
  it("shows every page when there are seven or fewer", () => {
    expect(labels(pageItems(3, 7))).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  });

  it("shows the current page with its neighbours and both ends in the middle", () => {
    expect(labels(pageItems(15, 30))).toEqual(["1", "…", "14", "15", "16", "…", "30"]);
  });

  it("keeps the first five pages together near the start", () => {
    expect(labels(pageItems(4, 30))).toEqual(["1", "2", "3", "4", "5", "…", "30"]);
  });

  it("keeps the last five pages together near the end", () => {
    expect(labels(pageItems(27, 30))).toEqual(["1", "…", "26", "27", "28", "29", "30"]);
  });

  it("clamps a page outside the range", () => {
    expect(labels(pageItems(99, 30))).toEqual(["1", "…", "26", "27", "28", "29", "30"]);
  });

  it("returns nothing when there are no pages", () => {
    expect(pageItems(1, 0)).toEqual([]);
  });

  it("returns nothing when the page count is not a number", () => {
    expect(pageItems(1, Number.NaN)).toEqual([]);
  });
});

describe("parsePageInput", () => {
  it("reads a typed page inside the range", () => {
    expect(parsePageInput(" 15 ", 30)).toBe(15);
  });

  it("rejects a page past the last one", () => {
    expect(parsePageInput("31", 30)).toBeNull();
  });

  it("rejects zero", () => {
    expect(parsePageInput("0", 30)).toBeNull();
  });

  it("rejects text that is not a whole number", () => {
    expect(parsePageInput("1,5", 30)).toBeNull();
  });

  it("rejects an empty value", () => {
    expect(parsePageInput("   ", 30)).toBeNull();
  });
});
