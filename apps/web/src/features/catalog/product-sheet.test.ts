import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { optionStockRows, sheetPhotos } from "./product-sheet";

function bag(overrides: Partial<SellableCatalogProduct>): SellableCatalogProduct {
  return {
    id: "bege",
    sku: "BOL-1",
    title: "BOLSA DE MAO - BEGE",
    description: "",
    costCents: 2786,
    weightGrams: 300,
    suggestedPriceCents: 4190,
    stock: 4,
    stockUpdatedAt: new Date("2026-12-12T12:00:00Z"),
    imageUrl: null,
    imageUrls: [],
    categoryName: null,
    categorySlug: null,
    supplierId: "stockshopp",
    supplierName: "StockShopp",
    published: false,
    model: null,
    color: null,
    size: null,
    ...overrides,
  };
}

describe("optionStockRows", () => {
  it("names each option by colour and size with its stock", () => {
    const members = [
      bag({ id: "a", color: "Bege", size: "M", stock: 3 }),
      bag({ id: "b", color: "Preto", size: null, stock: 0 }),
    ];

    expect(optionStockRows(members)).toEqual([
      { productId: "a", label: "Bege · M", stock: 3 },
      { productId: "b", label: "Preto", stock: 0 },
    ]);
  });

  it("falls back to the title and never shows negative stock", () => {
    expect(optionStockRows([bag({ stock: -2 })])).toEqual([
      { productId: "bege", label: "BOLSA DE MAO - BEGE", stock: 0 },
    ]);
  });
});

describe("sheetPhotos", () => {
  it("lists the own photo first and each photo once", () => {
    const product = bag({
      imageUrl: "https://cdn.example.com/a.jpg",
      imageUrls: ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg", " "],
    });

    expect(sheetPhotos(product)).toEqual([
      "https://cdn.example.com/a.jpg",
      "https://cdn.example.com/b.jpg",
    ]);
  });
});
