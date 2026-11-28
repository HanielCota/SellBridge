import { describe, expect, it } from "vitest";
import {
  categoryIdResolver,
  unknownCategoryNotice,
  type ImportCategory,
} from "./import-category.ts";

const CATEGORIES: readonly ImportCategory[] = [
  { id: "id-beauty", slug: "beleza", name: "Beleza e cuidados pessoais" },
  { id: "id-shoes", slug: "calcados", name: "Calçados" },
  { id: "id-women", slug: "moda-feminina", name: "Moda feminina" },
  { id: "id-men", slug: "moda-masculina", name: "Moda masculina" },
];

describe("categoryIdResolver", () => {
  it("finds a category by its slug", () => {
    const idOf = categoryIdResolver(CATEGORIES);

    expect(idOf("calcados")).toBe("id-shoes");
  });

  it("finds a category by its name ignoring case, accents and extra spaces", () => {
    const idOf = categoryIdResolver(CATEGORIES);

    expect(idOf("  CALCADOS ")).toBe("id-shoes");
    expect(idOf("calçados")).toBe("id-shoes");
    expect(idOf("beleza  e Cuidados pessoais")).toBe("id-beauty");
  });

  it("prefers the slug when another category is named like it", () => {
    const idOf = categoryIdResolver([
      { id: "by-name", slug: "outra", name: "Moda" },
      { id: "by-slug", slug: "moda", name: "Moda geral" },
    ]);

    expect(idOf("moda")).toBe("by-slug");
  });

  it("returns undefined for a value no category has", () => {
    const idOf = categoryIdResolver(CATEGORIES);

    expect(idOf("Cosméticos")).toBeUndefined();
  });
});

describe("unknownCategoryNotice", () => {
  it("names the value received and says the product enters without a category", () => {
    const notice = unknownCategoryNotice(" Cera ", CATEGORIES);

    expect(notice).toBe(
      'A categoria "Cera" não existe no SellBridge: o produto entra sem categoria e só vai à venda depois que alguém escolher uma na lista de produtos.',
    );
  });

  it("says a product that already had a category keeps it", () => {
    const notice = unknownCategoryNotice("Cera", CATEGORIES, { keepsCurrentCategory: true });

    expect(notice).toBe(
      'A categoria "Cera" não existe no SellBridge: o produto continua com a categoria que já tinha.',
    );
  });

  it("suggests the closest categories when some are close", () => {
    const notice = unknownCategoryNotice("Moda", CATEGORIES);

    expect(notice).toMatch(/ Parecidas: Moda feminina, Moda masculina.$/);
  });

  it("suggests a category for a typo in its name", () => {
    expect(unknownCategoryNotice("Calcado", CATEGORIES)).toMatch(/ Parecidas: Calçados.$/);
  });

  it("does not suggest a category that only shares a few letters", () => {
    const notice = unknownCategoryNotice("Cosméticos", [
      ...CATEGORIES,
      { id: "id-tech", slug: "eletronicos", name: "Eletrônicos e acessórios" },
    ]);

    expect(notice).not.toContain("Parecidas");
  });
});
