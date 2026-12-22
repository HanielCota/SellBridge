import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { sellableCatalogSearchSchema } from "@sellbridge/shared/schemas";
import { describe, expect, it } from "vitest";
import { soldProductSearch, supplierProductAction } from "./sell-product";

const STORE_ID = "0b0e6f0e-52f5-4a8e-9f0b-0d3a1c0f2a11";
const HAIRBAND: SellableCatalogProduct = {
  id: "hairband",
  sku: "053-FAI-LAF-K07",
  title: "Faixa de cabelo infantil laço com flores",
  description: "Kit com 2 faixas",
  costCents: 969,
  weightGrams: 50,
  suggestedPriceCents: 1190,
  stock: 100,
  stockUpdatedAt: new Date("2026-12-02T12:00:00Z"),
  imageUrl: null,
  imageUrls: [],
  categoryName: "Infantil",
  categorySlug: "infantil",
  supplierId: "7c1d2f7a-3a55-4a53-8a5f-3b6b1d9e4c22",
  supplierName: "StockShopp",
  published: false,
  model: null,
  color: null,
  size: null,
};

describe("supplierProductAction", () => {
  it("publishes when a store of hers sells the supplier", () => {
    expect(supplierProductAction(HAIRBAND, { canPublish: true, storeCount: 1 })).toBe("publish");
  });

  it("asks for the store when none of hers sells the supplier, even with a single one", () => {
    expect(supplierProductAction(HAIRBAND, { canPublish: false, storeCount: 1 })).toBe(
      "choose-store",
    );
  });

  it("leads to connecting a store when she has none", () => {
    expect(supplierProductAction(HAIRBAND, { canPublish: false, storeCount: 0 })).toBe(
      "connect-store",
    );
  });

  it("offers nothing to do with a sold-out product", () => {
    const soldOut = { ...HAIRBAND, stock: 0 };

    expect(supplierProductAction(soldOut, { canPublish: true, storeCount: 1 })).toBe("sold-out");
    expect(supplierProductAction(soldOut, { canPublish: false, storeCount: 1 })).toBe("sold-out");
  });
});

describe("soldProductSearch", () => {
  it("opens the Catálogo on the chosen store, the supplier and the product", () => {
    const search = sellableCatalogSearchSchema.parse(soldProductSearch(HAIRBAND, STORE_ID));

    expect(search).toMatchObject({
      store: STORE_ID,
      supplier: HAIRBAND.supplierId,
      query: "Faixa de cabelo infantil laço com flores",
      page: 1,
    });
  });
});
