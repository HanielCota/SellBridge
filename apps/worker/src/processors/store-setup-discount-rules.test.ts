import { describe, expect, it } from "vitest";
import { discountItemsOf, discountOutcome } from "./store-setup-discount-rules.ts";

describe("discountItemsOf", () => {
  it("waits while a product is still publishing", () => {
    expect(
      discountItemsOf([
        { status: "published", externalId: "101" },
        { status: "publishing", externalId: null },
      ]),
    ).toEqual({ kind: "wait" });
  });

  it("discounts each published Shopee item once and leaves failed products out", () => {
    expect(
      discountItemsOf([
        { status: "published", externalId: "101" },
        { status: "published", externalId: "101" },
        { status: "paused", externalId: "202" },
        { status: "error", externalId: null },
      ]),
    ).toEqual({ kind: "ready", itemIds: [101, 202] });
  });
});

describe("discountOutcome", () => {
  it("completes when some items were added and keeps the first refusal", () => {
    expect(discountOutcome(3, [{ error: "discount.item_status_abnormal" }])).toEqual({
      state: "completed",
      error: "discount.item_status_abnormal",
    });
  });

  it("completes a retry whose items were already in the discount", () => {
    expect(discountOutcome(0, [{ error: "discount.item_in_promotion" }])).toEqual({
      state: "completed",
      error: null,
    });
  });

  it("fails with Shopee's reason when no item got in", () => {
    expect(discountOutcome(0, [{ error: "discount.item_in_other_promotion" }])).toEqual({
      state: "failed",
      error: "discount.item_in_other_promotion",
    });
    expect(discountOutcome(0, [])).toEqual({ state: "failed", error: "no_discountable_items" });
  });
});
