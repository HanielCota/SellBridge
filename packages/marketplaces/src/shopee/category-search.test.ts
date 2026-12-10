import { describe, expect, it } from "vitest";
import type { ShopeeCategory } from "./category-match.ts";
import { MAX_CATEGORY_OPTIONS, searchLeafCategories } from "./category-search.ts";

function category(
  categoryId: number,
  parentCategoryId: number,
  name: string | null,
  hasChildren = false,
): ShopeeCategory {
  return { categoryId, parentCategoryId, name, hasChildren };
}

const TREE = [
  category(1, 0, "Roupas Femininas", true),
  category(11, 1, "Vestidos", true),
  category(111, 11, "Vestido Midi"),
  category(112, 11, "Vestido Longo"),
  category(12, 1, "Saias"),
  category(2, 0, "Áudio", true),
  category(21, 2, "Fones de Ouvido"),
  category(22, 2, "Caixas de Som"),
];

describe("searchLeafCategories", () => {
  it("finds leaf categories by a word, accents and plurals aside, with the path from the top", () => {
    const options = searchLeafCategories(TREE, "audio fones");

    expect(options).toEqual([{ categoryId: 21, path: ["Áudio", "Fones de Ouvido"] }]);
  });

  it("never offers a category that has subcategories, which Shopee refuses", () => {
    const options = searchLeafCategories(TREE, "vestidos");

    expect(options.map((option) => option.categoryId)).toEqual([112, 111]);
  });

  it("puts categories named by the words before those only under a matching parent", () => {
    const options = searchLeafCategories(TREE, "roupas");

    expect(options.map((option) => option.categoryId)).toEqual([12, 112, 111]);
  });

  it.each(["", "   ", "--"])("returns nothing when nothing was typed (%j)", (text) => {
    expect(searchLeafCategories(TREE, text)).toEqual([]);
  });

  it("returns nothing when no category has every word", () => {
    expect(searchLeafCategories(TREE, "vestido fone")).toEqual([]);
  });

  it(`stops at ${MAX_CATEGORY_OPTIONS} options`, () => {
    const many = Array.from({ length: MAX_CATEGORY_OPTIONS + 5 }, (_, index) =>
      category(1000 + index, 0, `Capa ${index}`),
    );

    expect(searchLeafCategories(many, "capa")).toHaveLength(MAX_CATEGORY_OPTIONS);
  });
});
