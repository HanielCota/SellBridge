import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { looseMembersAsModel } from "./loose-group-card";

function bag(id: string, title: string): SellableCatalogProduct {
  return {
    id,
    sku: `BOL-${id}`,
    title,
    description: "Bolsa de mão em couro sintético.",
    costCents: 2786,
    weightGrams: 300,
    suggestedPriceCents: 4190,
    stock: 4,
    stockUpdatedAt: new Date("2026-12-12T12:00:00Z"),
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
}

const MEMBERS = [
  bag("bege", "BOLSA DE MAO - BEGE"),
  bag("preto", "BOLSA DE MAO - PRETO"),
  bag("rose", "BOLSA DE MAO - ROSÊ"),
];

const CARD = {
  ...bag("bege", "BOLSA DE MAO - BEGE"),
  looseGroup: {
    productIds: ["bege", "preto", "rose"],
    titles: MEMBERS.map((member) => member.title),
    stock: 12,
    minCostCents: 2786,
    maxCostCents: 2786,
  },
};

describe("looseMembersAsModel", () => {
  it("shows loose colours as one model's options, each with its colour", () => {
    const members = looseMembersAsModel(CARD, MEMBERS);

    expect(members.map((member) => member.color)).toEqual(["BEGE", "PRETO", "ROSÊ"]);
    expect(members.every((member) => member.model?.id === "loose:bege")).toBe(true);
    expect(members[0]?.model).toMatchObject({
      title: "BOLSA DE MAO",
      colors: 3,
      sizes: 0,
      stock: 12,
      colorNames: ["BEGE", "PRETO", "ROSÊ"],
    });
  });

  it("leaves the members as they came when their names are not one model", () => {
    const mixed = [MEMBERS[0], bag("mochila", "MOCHILA - PRETO")].flatMap((member) =>
      member === undefined ? [] : [member],
    );

    const members = looseMembersAsModel(CARD, mixed);

    expect(members.every((member) => member.model === null)).toBe(true);
  });
});
