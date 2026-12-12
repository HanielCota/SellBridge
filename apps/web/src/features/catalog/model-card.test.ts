import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { cardView, singleModelHeading } from "./model-card";

const BAG: SellableCatalogProduct = {
  id: "bege",
  sku: "BOL-BEGE",
  title: "BOLSA DE MAO - BEGE",
  description: "Bolsa",
  costCents: 2786,
  weightGrams: 300,
  suggestedPriceCents: 4190,
  stock: 4,
  stockUpdatedAt: new Date("2026-12-07T12:00:00Z"),
  imageUrl: null,
  imageUrls: [],
  categoryName: "Bolsas",
  categorySlug: "bolsas",
  supplierId: "stockshopp",
  supplierName: "StockShopp",
  published: false,
  model: null,
  color: null,
  size: null,
};

const MODEL = {
  id: "bag-model",
  title: "Bolsa de Mão",
  options: 3,
  colors: 3,
  sizes: 0,
  stock: 9,
  minCostCents: 2786,
  maxCostCents: 2786,
  imageUrls: ["https://cdn.example.com/bolsa.jpg"],
  colorNames: ["Bege", "Preto", "Rosê"],
};

describe("cardView", () => {
  it("shows loose colours of one model as one card with the model's name", () => {
    const looseGroup = {
      productIds: ["bege", "preto", "rose"],
      titles: ["BOLSA DE MAO - BEGE", "BOLSA DE MAO - PRETO", "BOLSA DE MAO - ROSÊ"],
      stock: 292,
      minCostCents: 2786,
      maxCostCents: 2786,
    };

    const view = cardView({ ...BAG, looseGroup });

    expect(view).toEqual({
      title: "BOLSA DE MAO",
      stock: 292,
      imageUrl: null,
      options: "3 cores",
      pricesVary: false,
      colorNames: "BEGE, PRETO, ROSÊ",
    });
  });

  it("names the sizes of loose products and flags sizes that cost differently", () => {
    const looseGroup = {
      productIds: ["a", "b"],
      titles: ["BOTINHA INFANTIL - PINK 26/27", "BOTINHA INFANTIL - PINK 28/29"],
      stock: 5,
      minCostCents: 4000,
      maxCostCents: 4500,
    };

    const view = cardView({ ...BAG, title: "BOTINHA INFANTIL - PINK 26/27", looseGroup });

    expect(view.title).toBe("BOTINHA INFANTIL");
    expect(view.options).toBe("1 cor · 2 tamanhos");
    expect(view.pricesVary).toBe(true);
  });

  it("shows a product outside a grid as itself", () => {
    expect(cardView(BAG)).toEqual({
      title: "BOLSA DE MAO - BEGE",
      stock: 4,
      imageUrl: null,
      options: null,
      pricesVary: false,
      colorNames: null,
    });
  });

  it("shows a model card with the model's name, colours, whole stock and its photo", () => {
    expect(cardView({ ...BAG, model: MODEL })).toEqual({
      title: "Bolsa de Mão",
      stock: 9,
      imageUrl: "https://cdn.example.com/bolsa.jpg",
      options: "3 cores",
      pricesVary: false,
      colorNames: "Bege, Preto, Rosê",
    });
  });

  it("names colours and sizes together and flags colours that cost differently", () => {
    const view = cardView({
      ...BAG,
      model: { ...MODEL, options: 6, sizes: 2, maxCostCents: 2990 },
    });

    expect(view.options).toBe("3 cores · 2 tamanhos");
    expect(view.pricesVary).toBe(true);
  });

  it("names the first three colours and counts the rest", () => {
    const colorNames = ["Azul", "Bege", "Preto", "Rosê", "Verde"];

    const view = cardView({ ...BAG, model: { ...MODEL, colors: 5, colorNames } });

    expect(view.colorNames).toBe("Azul, Bege, Preto e mais 2");
  });
});

describe("singleModelHeading", () => {
  it("names the model and its one listing when every product is one of its colours", () => {
    const colours = ["bege", "preto", "rose"].map((id) => ({ ...BAG, id, model: MODEL }));

    expect(singleModelHeading(colours)).toEqual({
      title: "Publicar Bolsa de Mão",
      summary: "1 anúncio com 3 cores",
    });
  });

  it("keeps the products heading when the choice mixes a model with another product", () => {
    const mixed = [
      { ...BAG, model: MODEL },
      { ...BAG, id: "other" },
    ];

    expect(singleModelHeading(mixed)).toBeNull();
  });
});
