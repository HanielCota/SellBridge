import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import {
  confirmedGroups,
  type GroupDraft,
  groupDraftProblems,
  groupHasSizes,
  initialGroupDrafts,
  plannedListings,
} from "./bulk-group-drafts";

function catalogProduct(id: string, title: string): SellableCatalogProduct {
  return {
    id,
    sku: `SKU-${id}`,
    title,
    description: "Botinha com forro de veludo",
    costCents: 2000,
    weightGrams: 400,
    suggestedPriceCents: 4990,
    stock: 3,
    stockUpdatedAt: new Date("2026-12-01T12:00:00Z"),
    imageUrl: `https://example.com/${id}.jpg`,
    imageUrls: [`https://example.com/${id}.jpg`],
    categoryName: "Botas infantis",
    categorySlug: "botas-infantis",
    supplierId: "stockshopp",
    supplierName: "StockShopp",
    published: false,
  };
}

const PRODUCTS = [
  catalogProduct("pink-30", "BOTINHA INFANTIL FEMININA - ROSA BEBÊ 30/31"),
  catalogProduct("pink-32", "BOTINHA INFANTIL FEMININA - ROSA BEBÊ 32/33"),
  catalogProduct("black-30", "BOTINHA INFANTIL FEMININA - PRETA 30/31"),
  catalogProduct("sandal", "SANDÁLIA PRAIA ADULTO"),
];
const BY_ID = new Map(PRODUCTS.map((product) => [product.id, product]));

function bootDraft(): GroupDraft {
  const [draft] = initialGroupDrafts(PRODUCTS);
  if (draft === undefined) {
    throw new Error("the boots were not suggested as one listing");
  }
  return draft;
}

describe("initialGroupDrafts", () => {
  it("suggests the colours and sizes of one boot as one joined listing, read from the names", () => {
    const draft = bootDraft();

    expect(draft.joined).toBe(true);
    expect(draft.products).toEqual([
      { productId: "black-30", checked: true, color: "PRETA", size: "30/31" },
      { productId: "pink-30", checked: true, color: "ROSA BEBÊ", size: "30/31" },
      { productId: "pink-32", checked: true, color: "ROSA BEBÊ", size: "32/33" },
    ]);
  });
});

describe("groupDraftProblems", () => {
  it("points at the product whose colour and size repeat another", () => {
    const draft = bootDraft();
    const repeated = {
      ...draft,
      products: draft.products.map((product) =>
        product.productId === "pink-32" ? { ...product, size: "30/31" } : product,
      ),
    };

    const problems = groupDraftProblems(repeated, BY_ID);

    expect(Object.keys(problems.byProduct)).toContain("pink-32");
  });

  it("has nothing to say about a listing she chose to publish separately", () => {
    const draft = { ...bootDraft(), joined: false, title: "" };

    expect(groupDraftProblems(draft, BY_ID)).toEqual({ general: [], byProduct: {} });
  });
});

describe("confirmedGroups", () => {
  it("sends only the products she kept, with the colour and size trimmed", () => {
    const draft = bootDraft();
    const edited = {
      ...draft,
      title: "  Botinha Infantil Feminina  ",
      products: draft.products.map((product) =>
        product.productId === "black-30"
          ? { ...product, checked: false }
          : { ...product, color: ` ${product.color} ` },
      ),
    };

    expect(confirmedGroups([edited])).toEqual([
      {
        title: "Botinha Infantil Feminina",
        mainProductId: expect.any(String),
        products: [
          { productId: "pink-30", color: "ROSA BEBÊ", size: "30/31" },
          { productId: "pink-32", color: "ROSA BEBÊ", size: "32/33" },
        ],
      },
    ]);
  });

  it("sends no group when she unjoined it or kept a single product", () => {
    const draft = bootDraft();
    const single = {
      ...draft,
      products: draft.products.map((product, index) => ({ ...product, checked: index === 0 })),
    };

    expect(confirmedGroups([{ ...draft, joined: false }, single])).toEqual([]);
  });
});

describe("plannedListings", () => {
  it("counts the grouped boots once on Shopee and per size on Mercado Livre", () => {
    const groups = confirmedGroups([bootDraft()]);

    const listings = plannedListings({
      productIds: PRODUCTS.map((product) => product.id),
      groups,
      stores: [
        { id: "shopee-1", marketplace: "shopee" },
        { id: "ml-1", marketplace: "mercado_livre" },
      ],
    });

    // Shopee: one boot listing and the sandal; Mercado Livre: three sizes and the sandal.
    expect(listings).toBe(2 + 4);
  });
});

describe("groupHasSizes", () => {
  // Regression: bags without sizes showed an empty "Tamanho" on every colour, which a reseller
  // testing in production did not understand.
  it("says a listing of colours only has no sizes", () => {
    const products = [
      { productId: "a", checked: true, color: "Preta", size: "" },
      { productId: "b", checked: true, color: "Rosa", size: "  " },
    ];

    expect(groupHasSizes(products)).toBe(false);
  });

  it("says a listing has sizes when one product has a size", () => {
    const products = [
      { productId: "a", checked: true, color: "Preta", size: "" },
      { productId: "b", checked: true, color: "Preta", size: "32/33" },
    ];

    expect(groupHasSizes(products)).toBe(true);
  });
});
