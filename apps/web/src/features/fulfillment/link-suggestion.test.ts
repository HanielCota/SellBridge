import { describe, expect, it } from "vitest";
import type { LinkProduct } from "./link-products";
import { adNameOf, suggestedProduct } from "./link-suggestion";

function product(id: string, overrides: Partial<LinkProduct> = {}): LinkProduct {
  return {
    id,
    sku: id,
    title: `Kit Camiseta ${id}`,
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

describe("adNameOf", () => {
  it("drops the colour and size Shopee appends", () => {
    expect(adNameOf("Kit Camiseta Básica - Preto,M")).toBe("Kit Camiseta Básica");
  });

  it("keeps a title without variation", () => {
    expect(adNameOf("Bolsa Couro")).toBe("Bolsa Couro");
  });
});

describe("suggestedProduct", () => {
  it("proposes the combination of the sold colour and size", () => {
    const candidates = [
      product("black-p", { size: "P" }),
      product("black-m", { size: "M" }),
      product("white-m", { color: "Branco", size: "M" }),
    ];

    expect(suggestedProduct("Kit Camiseta - Preto,M", candidates)?.id).toBe("black-m");
  });

  it("proposes nothing when two grids have the sold colour and size", () => {
    const candidates = [product("first"), product("second", { modelId: "model-2" })];

    expect(suggestedProduct("Kit Camiseta - Preto,M", candidates)).toBeNull();
  });

  it("prefers the grid named exactly like the ad when several grids fit", () => {
    const candidates = [
      product("kit", { modelTitle: "Kit Camiseta Básica" }),
      product("other", { modelId: "model-2", modelTitle: "Kit Camiseta Básica Infantil" }),
    ];

    expect(suggestedProduct("Kit Camiseta Basica - Preto,M", candidates)?.id).toBe("kit");
  });

  it("proposes nothing when no combination fits", () => {
    expect(suggestedProduct("Kit Camiseta - Verde,GG", [product("black-m")])).toBeNull();
  });

  it("proposes the only result for an ad without variation", () => {
    const only = product("bag", { modelId: null, color: null, size: null });

    expect(suggestedProduct("Bolsa Couro", [only])?.id).toBe("bag");
  });

  it("proposes nothing for an ad without variation that finds several products", () => {
    expect(suggestedProduct("Bolsa Couro", [product("a"), product("b")])).toBeNull();
  });
});
