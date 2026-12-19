import { describe, expect, it } from "vitest";
import { storeSetupDiscountPrice, storeSetupDiscountWindow } from "./store-setup-discount.ts";

describe("storeSetupDiscountPrice", () => {
  it("takes the percentage off and rounds down to the cent", () => {
    expect(storeSetupDiscountPrice(49.9, 10)).toBe(44.91);
    expect(storeSetupDiscountPrice(19.99, 15)).toBe(16.99);
  });

  it("avoids float drift on prices in reais", () => {
    expect(storeSetupDiscountPrice(0.3, 50)).toBe(0.15);
  });

  it("returns null when the discount would not lower the price", () => {
    expect(storeSetupDiscountPrice(0.01, 10)).toBeNull();
  });
});

describe("storeSetupDiscountWindow", () => {
  it("starts more than an hour from now and lasts less than 180 days", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const { startTime, endTime } = storeSetupDiscountWindow(now);

    expect(startTime - now.getTime() / 1000).toBeGreaterThan(60 * 60);
    expect(endTime - startTime).toBeLessThan(180 * 24 * 60 * 60);
    expect(endTime - startTime).toBeGreaterThan(60 * 60);
  });
});
