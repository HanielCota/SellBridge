import { describe, expect, it } from "vitest";
import { type LinkProduct, productsByModel, soldItemLabel, variantLabel } from "./link-products";

function product(overrides: Partial<LinkProduct>): LinkProduct {
  return {
    id: "product-1",
    sku: "SKU-1",
    title: "Kit Camiseta Preto M",
    supplierName: "Malhas Sul",
    imageUrl: null,
    stock: 5,
    costCents: 2_190,
    modelId: "model-1",
    modelTitle: "Kit Camiseta",
    color: "Preto",
    size: "M",
    ...overrides,
  };
}

describe("productsByModel", () => {
  it("puts every colour and size of one grid on the same card, in search order", () => {
    const groups = productsByModel([
      product({ id: "a", size: "P" }),
      product({ id: "loose", modelId: null, modelTitle: null, title: "Bolsa Couro" }),
      product({ id: "b", size: "M" }),
    ]);

    expect(groups.map((group) => group.title)).toEqual(["Kit Camiseta", "Bolsa Couro"]);
    expect(groups[0]?.products.map((item) => item.id)).toEqual(["a", "b"]);
  });
});

describe("productsByModel order", () => {
  it("lists each colour from the smallest size to the largest", () => {
    const groups = productsByModel([
      product({ id: "g", size: "G" }),
      product({ id: "white", color: "Branco", size: "M" }),
      product({ id: "p", size: "P" }),
      product({ id: "m", size: "M" }),
    ]);

    expect(groups[0]?.products.map((item) => item.id)).toEqual(["white", "p", "m", "g"]);
  });
});

describe("variantLabel", () => {
  it("names a grid product by its colour and size", () => {
    expect(variantLabel(product({}))).toBe("Preto · M");
  });

  it("names a product outside a grid by its title", () => {
    expect(variantLabel(product({ color: null, size: null, title: "Bolsa Couro" }))).toBe(
      "Bolsa Couro",
    );
  });
});

describe("soldItemLabel", () => {
  it("shows the colour and size the marketplace appended to the ad name", () => {
    expect(soldItemLabel("Kit Camiseta Básica - Preto,M", 0)).toBe("Preto · M");
  });

  it("falls back to the item's place in the sale", () => {
    expect(soldItemLabel("Bolsa Couro", 1)).toBe("Item 2");
  });
});
