import { describe, expect, it } from "vitest";
import {
  activeSummaryCard,
  moderatedReviewsInputSchema,
  moderationInput,
  moderationSearchSchema,
  ratingRange,
} from "./moderation-search";

const DEFAULTS = {
  page: 1,
  withComment: true,
  period: "30d",
  nota: "todas",
  criterio: "todos",
};

describe("moderationSearchSchema", () => {
  it("opens on page 1, the last 30 days, with only commented reviews", () => {
    expect(moderationSearchSchema.parse({})).toEqual(DEFAULTS);
  });

  it("keeps the filters the reader chose", () => {
    expect(
      moderationSearchSchema.parse({
        page: 3,
        withComment: false,
        nota: "baixas",
        criterio: "packaging:bad",
        fornecedor: "Brás",
      }),
    ).toEqual({
      ...DEFAULTS,
      page: 3,
      withComment: false,
      nota: "baixas",
      criterio: "packaging:bad",
      fornecedor: "Brás",
    });
  });

  it("falls back to the defaults for a hand-edited address", () => {
    expect(
      moderationSearchSchema.parse({
        page: -2,
        withComment: "talvez",
        nota: "9",
        criterio: "price:bad",
      }),
    ).toEqual(DEFAULTS);
    expect(moderationSearchSchema.parse({ page: 10_001 })).toEqual(DEFAULTS);
  });
});

describe("moderatedReviewsInputSchema", () => {
  it("accepts every supplier, or one supplier by id", () => {
    expect(moderatedReviewsInputSchema.parse({ withCommentOnly: true })).toEqual({
      withCommentOnly: true,
      page: 1,
      rating: "todas",
    });
    const supplierId = "0f6a8f4e-5d0b-4c47-9e57-3f0c3b2a1d10";
    expect(
      moderatedReviewsInputSchema.parse({ supplierId, withCommentOnly: false, page: 2 }),
    ).toEqual({ supplierId, withCommentOnly: false, page: 2, rating: "todas" });
  });

  it("refuses a supplier id that is not a uuid and a page out of range", () => {
    expect(moderatedReviewsInputSchema.safeParse({ supplierId: "1 or 1=1" }).success).toBe(false);
    expect(moderatedReviewsInputSchema.safeParse({ withCommentOnly: true, page: 0 }).success).toBe(
      false,
    );
    expect(moderatedReviewsInputSchema.safeParse({ page: 1 }).success).toBe(false);
  });

  it("refuses a tag that is not a review aspect", () => {
    expect(
      moderatedReviewsInputSchema.safeParse({ withCommentOnly: true, tag: "price:bad" }).success,
    ).toBe(false);
  });
});

describe("ratingRange", () => {
  it("reads low as up to 3 stars and good as from 4", () => {
    expect(ratingRange("baixas")).toEqual({ ratingMax: 3 });
    expect(ratingRange("boas")).toEqual({ ratingMin: 4 });
  });

  it("reads one number of stars as both ends", () => {
    expect(ratingRange("2")).toEqual({ ratingMin: 2, ratingMax: 2 });
  });

  it("leaves the stars open for every rating", () => {
    expect(ratingRange("todas")).toEqual({});
  });
});

describe("moderationInput", () => {
  it("sends no tag for every aspect and no supplier search for an empty box", () => {
    const input = moderationInput({
      ...DEFAULTS,
      period: "30d",
      nota: "todas",
      criterio: "todos",
      fornecedor: "",
    });

    expect(input.tag).toBeUndefined();
    expect(input.supplierQuery).toBeUndefined();
  });
});

describe("activeSummaryCard", () => {
  it("lights the card whose filter is in use, not always the first", () => {
    expect(activeSummaryCard({ nota: "baixas", criterio: "todos" }, "damaged")).toBe("low");
    expect(activeSummaryCard({ nota: "todas", criterio: "damaged" }, "damaged")).toBe("complaint");
    expect(activeSummaryCard({ nota: "todas", criterio: "todos" }, "damaged")).toBe("all");
  });

  it("lights none when no card applies the filters in use", () => {
    expect(activeSummaryCard({ nota: "5", criterio: "todos" }, "damaged")).toBeNull();
    expect(activeSummaryCard({ nota: "todas", criterio: "late" }, "damaged")).toBeNull();
  });
});
