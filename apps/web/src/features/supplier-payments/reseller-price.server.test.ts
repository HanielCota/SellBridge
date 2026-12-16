import { describe, expect, it, vi } from "vitest";

const lookups = vi.hoisted(() => ({ open: 0, mostOpen: 0 }));

// One own-stock supplier; every other one has no Asaas account, so the standard rates apply.
vi.mock("./asaas.server", () => ({
  asaasContext: () => null,
  ownStockSupplierIds: async () => new Set(["own-stock"]),
  receivingAccountsOf: async () => {
    lookups.open += 1;
    lookups.mostOpen = Math.max(lookups.mostOpen, lookups.open);
    await new Promise((resolve) => setTimeout(resolve, 1));
    lookups.open -= 1;
    return { receiving: { provider: "none" }, asaas: null };
  },
}));

const { resellerPricing } = await import("./reseller-price.server");

describe("resellerPricing", () => {
  it("keeps the store's own stock at its cost", async () => {
    const priceOf = await resellerPricing(["own-stock"]);

    expect(priceOf("own-stock", 1000)).toBe(1000);
  });

  it("puts the payment fee inside a supplier's cost", async () => {
    const priceOf = await resellerPricing(["supplier"]);

    expect(priceOf("supplier", 1000)).toBeGreaterThan(1000);
  });

  it("reads at most ten suppliers at a time", async () => {
    const supplierIds = Array.from({ length: 35 }, (_, index) => `supplier-${index}`);

    const priceOf = await resellerPricing(supplierIds);

    expect(lookups.mostOpen).toBe(10);
    expect(priceOf("supplier-34", 1000)).toBeGreaterThan(1000);
  });
});
