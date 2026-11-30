import { describe, expect, it } from "vitest";
import { chooseLeafBelow, type ShopeeCategory } from "./category-match.ts";

const BAGS = 100_001;

function category(
  categoryId: number,
  parentCategoryId: number | null,
  name: string | null,
  hasChildren = false,
): ShopeeCategory {
  return { categoryId, parentCategoryId, name, hasChildren };
}

const TREE = [
  category(BAGS, 0, "Bolsas Femininas", true),
  category(100_021, BAGS, "Bolsas de Ombro"),
  category(100_022, BAGS, "Bolsas Transversais"),
  category(100_030, BAGS, "Carteiras", true),
  category(100_031, 100_030, "Carteiras de Mão"),
  category(200_001, 0, "Calçados Femininos", true),
  category(200_011, 200_001, "Sandálias"),
];

describe("chooseLeafBelow", () => {
  it("picks the one subcategory whose name the title carries, accents and plurals aside", () => {
    const choice = chooseLeafBelow(TREE, [BAGS], "Bolsa feminina baguete pequena de ombro rosê");

    expect(choice).toEqual({ kind: "leaf", categoryId: 100_021 });
  });

  it("reaches leaves nested more than one level below the suggestion", () => {
    const choice = chooseLeafBelow(TREE, [BAGS], "Carteira de mão couro");

    expect(choice).toEqual({ kind: "leaf", categoryId: 100_031 });
  });

  it("lists the tied subcategories instead of guessing between them", () => {
    const choice = chooseLeafBelow(TREE, [BAGS], "BOLSA BAGUETE - ROSÊ");

    expect(choice).toEqual({
      kind: "ambiguous",
      options: ["Bolsas de Ombro", "Bolsas Transversais"],
    });
  });

  it("lists every subcategory when the title shares no word with any of them", () => {
    const choice = chooseLeafBelow(TREE, [BAGS], "Baguete rosê");

    expect(choice).toEqual({
      kind: "ambiguous",
      options: ["Bolsas de Ombro", "Bolsas Transversais", "Carteiras de Mão"],
    });
  });

  it("never picks a subcategory of a category Shopee did not suggest", () => {
    const choice = chooseLeafBelow(TREE, [BAGS], "Sandália rasteira");

    expect(choice.kind).toBe("ambiguous");
  });

  it("offers no option when the subcategories have no name", () => {
    const tree = [category(BAGS, 0, null, true), category(100_021, BAGS, null)];

    const choice = chooseLeafBelow(tree, [BAGS], "Bolsa de ombro");

    expect(choice).toEqual({ kind: "ambiguous", options: [] });
  });
});
