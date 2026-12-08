import { describe, expect, it } from "vitest";
import { costsPage } from "./costs-page";

const rows = Array.from({ length: 45 }, (_, index) => index + 1);

describe("costsPage", () => {
  it("shows twenty resellers per page, in the order received", () => {
    const first = costsPage(rows, 1);

    expect(first.items).toEqual(rows.slice(0, 20));
    expect(first).toMatchObject({ page: 1, totalPages: 3, total: 45 });
  });

  it("shows the rest on the last page", () => {
    expect(costsPage(rows, 3).items).toEqual([41, 42, 43, 44, 45]);
  });

  it("keeps the page inside the range when rows shrink or the page is odd", () => {
    expect(costsPage(rows, 9).page).toBe(3);
    expect(costsPage(rows, 0).page).toBe(1);
    expect(costsPage(rows, Number.NaN).page).toBe(1);
  });

  it("has one empty page when there are no rows", () => {
    expect(costsPage([], 1)).toEqual({ items: [], page: 1, totalPages: 1, total: 0 });
  });
});
