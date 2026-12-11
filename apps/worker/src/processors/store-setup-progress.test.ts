import { describe, expect, it } from "vitest";
import { planSetupProgress, type ProductOutcome } from "./store-setup-progress.ts";

const published = (productId: string): ProductOutcome => ({
  productId,
  state: "published",
  listingId: `listing-${productId}`,
  externalId: `item-${productId}`,
});

describe("planSetupProgress", () => {
  it("announces a published product with its Shopee address and the running count", () => {
    const outcomes: ProductOutcome[] = [published("a"), { productId: "b", state: "queued" }];

    const progress = planSetupProgress({
      setupId: "s",
      outcomes,
      alreadyNotified: new Set(),
      skippedCount: 0,
      shopId: "123",
    });

    expect(progress.events).toEqual([
      {
        type: "setup.product_published",
        data: {
          setupId: "s",
          productId: "a",
          listingId: "listing-a",
          listingUrl: "https://shopee.com.br/product/123/item-a",
          published: 1,
          total: 2,
        },
      },
    ]);
    expect(progress.notifiedIds).toEqual(["a"]);
    expect(progress.finished).toBe(false);
  });

  it("does not announce a product twice", () => {
    const progress = planSetupProgress({
      setupId: "s",
      outcomes: [published("a"), { productId: "b", state: "queued" }],
      alreadyNotified: new Set(["a"]),
      skippedCount: 0,
      shopId: "123",
    });

    expect(progress.events).toEqual([]);
  });

  it("completes when every product settled and at least one is live", () => {
    const progress = planSetupProgress({
      setupId: "s",
      outcomes: [published("a"), { productId: "b", state: "failed", code: "marketplace_rejected" }],
      alreadyNotified: new Set(["a"]),
      skippedCount: 1,
      shopId: "123",
    });

    expect(progress.events.map(({ type }) => type)).toEqual([
      "setup.product_failed",
      "setup.completed",
    ]);
    expect(progress.events.at(-1)?.data).toEqual({
      setupId: "s",
      published: 1,
      failed: 1,
      skipped: 1,
      shopUrl: "https://shopee.com.br/shop/123",
    });
    expect(progress.finished).toBe(true);
  });

  it("fails the setup when nothing went live", () => {
    const progress = planSetupProgress({
      setupId: "s",
      outcomes: [{ productId: "a", state: "failed", code: "error" }],
      alreadyNotified: new Set(),
      skippedCount: 2,
      shopId: null,
    });

    expect(progress.events.at(-1)).toEqual({
      type: "setup.failed",
      data: { setupId: "s", code: "nothing_published", failed: 1, skipped: 2 },
    });
  });
});
