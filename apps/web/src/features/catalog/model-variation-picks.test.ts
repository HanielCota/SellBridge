import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import type { GroupDraft } from "./bulk-group-drafts";
import {
  draftsWithPicks,
  keptProducts,
  toggleVariation,
  variationRows,
} from "./model-variation-picks";

function boot(id: string, color: string | null, size: string | null): SellableCatalogProduct {
  return {
    id,
    sku: `BOT-${id}`,
    title: `Botinha ${color ?? ""} ${size ?? ""}`,
    description: "Botinha com veludo",
    costCents: 3360,
    weightGrams: 400,
    suggestedPriceCents: 6990,
    stock: 10,
    stockUpdatedAt: new Date("2026-12-11T12:00:00Z"),
    imageUrl: null,
    imageUrls: [],
    categoryName: "Botas",
    categorySlug: "botas",
    supplierId: "stockshopp",
    supplierName: "StockShopp",
    published: false,
    model: null,
    color,
    size,
  };
}

const MEMBER_IDS = ["pink-28", "pink-26", "black-26"];

function entry(productId: string) {
  return { productId, checked: true, color: "", size: "" };
}

describe("variationRows", () => {
  it("lists each colour once with its sizes in size order, marking the sold out ones", () => {
    const rows = variationRows([
      boot("pink-28", "Pink", "28/29"),
      { ...boot("black-26", "Preto", "26/27"), stock: 0 },
      boot("pink-26", "Pink", "26/27"),
    ]);

    expect(rows).toEqual([
      {
        color: "Pink",
        options: [
          { productId: "pink-26", size: "26/27", soldOut: false },
          { productId: "pink-28", size: "28/29", soldOut: false },
        ],
      },
      { color: "Preto", options: [{ productId: "black-26", size: "26/27", soldOut: true }] },
    ]);
  });

  it("keeps a grid of colours only in one row per colour without sizes", () => {
    const rows = variationRows([boot("bege", "Bege", null)]);

    expect(rows).toEqual([
      { color: "Bege", options: [{ productId: "bege", size: null, soldOut: false }] },
    ]);
  });
});

describe("toggleVariation", () => {
  it("unmarks a kept combination", () => {
    const result = toggleVariation(new Set(), "pink-28", MEMBER_IDS);

    expect([...result.deselected]).toEqual(["pink-28"]);
    expect(result.refused).toBe(false);
  });

  it("marks an unmarked combination again", () => {
    const result = toggleVariation(new Set(["pink-28"]), "pink-28", MEMBER_IDS);

    expect(result.deselected.size).toBe(0);
    expect(result.refused).toBe(false);
  });

  it("keeps the last marked combination and says it refused", () => {
    const deselected = new Set(["pink-28", "pink-26"]);

    const result = toggleVariation(deselected, "black-26", MEMBER_IDS);

    expect(result.refused).toBe(true);
    expect(result.deselected).toBe(deselected);
  });
});

describe("keptProducts", () => {
  it("leaves the unmarked products out of the batch", () => {
    const products = [{ id: "pink-28" }, { id: "pink-26" }];

    expect(keptProducts(products, new Set(["pink-28"]))).toEqual([{ id: "pink-26" }]);
  });
});

describe("draftsWithPicks", () => {
  it("unchecks the unmarked combinations of a model listing only", () => {
    const drafts: GroupDraft[] = [
      {
        key: "model:boot",
        joined: true,
        fromModel: true,
        title: "Botinha",
        mainProductId: "pink-26",
        products: [entry("pink-26"), entry("pink-28")],
      },
      {
        key: "name:sandal",
        joined: true,
        fromModel: false,
        title: "Sandália",
        mainProductId: "pink-28",
        products: [entry("pink-28")],
      },
    ];

    const [model, byName] = draftsWithPicks(drafts, new Set(["pink-28"]));

    expect(model?.products.map((product) => product.checked)).toEqual([true, false]);
    expect(byName?.products.map((product) => product.checked)).toEqual([true]);
  });
});
