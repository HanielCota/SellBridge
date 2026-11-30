import { describe, expect, it } from "vitest";
import { hasComment, hasNoReviews, reviewReasons } from "./moderated-reviews";

describe("reviewReasons", () => {
  it("names each known reason as praise or complaint and skips tags the app no longer knows", () => {
    expect(reviewReasons(["dispatch:bad", "old:tag", "packaging:good"])).toEqual([
      { label: "Atrasou o despacho", praise: false },
      { label: "Boa embalagem", praise: true },
    ]);
    expect(reviewReasons([])).toEqual([]);
  });
});

describe("hasComment", () => {
  it("treats a blank or spaces-only comment as no comment", () => {
    expect(hasComment("")).toBe(false);
    expect(hasComment("   \n ")).toBe(false);
    expect(hasComment("Chegou amassado")).toBe(true);
  });
});

describe("hasNoReviews", () => {
  it("keeps the list (and its pager) on a page past the end", () => {
    const emptyPage = { items: [], total: 0 };
    // Page 3 of a supplier left with 12 reviews: no items here, but reviews exist.
    const pagePastTheEnd = { items: [], total: 12 };
    expect(hasNoReviews(emptyPage)).toBe(true);
    expect(hasNoReviews(pagePastTheEnd)).toBe(false);
  });
});
