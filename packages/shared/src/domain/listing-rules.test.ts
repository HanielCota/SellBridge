import { describe, expect, it } from "vitest";
import { canEditListingTitle, canRetryTarget, pauseTransition } from "./listing-rules.ts";

describe("retry rules", () => {
  it("only lets failed publications go back to the queue", () => {
    expect(canRetryTarget("error")).toBe(true);
    expect(canRetryTarget("published")).toBe(false);
  });
});

describe("canEditListingTitle", () => {
  it("allows a new title while every store failed before the marketplace created the ad", () => {
    const targets = [
      { status: "error", onMarketplace: false },
      { status: "error", onMarketplace: false },
    ] as const;

    expect(canEditListingTitle(targets)).toBe(true);
  });

  it("keeps the title once any store is live, queued or holds the ad", () => {
    expect(canEditListingTitle([{ status: "error", onMarketplace: true }])).toBe(false);
    expect(
      canEditListingTitle([
        { status: "error", onMarketplace: false },
        { status: "published", onMarketplace: true },
      ]),
    ).toBe(false);
    expect(canEditListingTitle([{ status: "pending", onMarketplace: false }])).toBe(false);
  });

  it("refuses a listing without stores", () => {
    expect(canEditListingTitle([])).toBe(false);
  });
});

describe("pauseTransition", () => {
  it("pauses live publications and resumes paused ones", () => {
    expect(pauseTransition(true)).toEqual({ from: "published", to: "paused" });
    expect(pauseTransition(false)).toEqual({ from: "paused", to: "published" });
  });
});
