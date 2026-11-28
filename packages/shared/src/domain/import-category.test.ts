import { describe, expect, it } from "vitest";
import {
  categoryIdResolver,
  suggestedCategories,
  unknownCategoryReason,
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

describe("unknownCategoryReason", () => {
  it("names the value received and suggests the closest categories", () => {
    const reason = unknownCategoryReason(" Moda ", CATEGORIES);

    expect(reason).toBe(
      "Categoria desconhecida: Moda. Categorias parecidas: Moda feminina, Moda masculina",
    );
  });

  it("suggests a category for a typo in its name", () => {
    const reason = unknownCategoryReason("Calcado", CATEGORIES);

    expect(reason).toBe("Categoria desconhecida: Calcado. Categorias parecidas: Calçados");
  });

  it("does not suggest a category that only shares a few letters", () => {
    const reason = unknownCategoryReason("Cosméticos", [
      ...CATEGORIES,
      { id: "id-tech", slug: "eletronicos", name: "Eletrônicos e acessórios" },
    ]);

    expect(reason).toContain("Categorias que existem:");
  });

  it("lists every category when none is close", () => {
    const reason = unknownCategoryReason("Cera", CATEGORIES);

    expect(reason).toBe(
      "Categoria desconhecida: Cera. Categorias que existem: Beleza e cuidados pessoais, Calçados, Moda feminina, Moda masculina",
    );
  });

  it("keeps the plain message when there are no categories at all", () => {
    expect(unknownCategoryReason("Cera", [])).toBe("Categoria desconhecida: Cera");
  });
});

describe("suggestedCategories", () => {
  it("reads the suggestion back from the reason", () => {
    const reason = unknownCategoryReason("Moda", CATEGORIES);

    expect(suggestedCategories(reason)).toBe(
      "Uma destas categorias: Moda feminina, Moda masculina",
    );
  });

  it("returns null when the reason carries no suggestion", () => {
    expect(suggestedCategories("Categoria desconhecida: Cera")).toBeNull();
  });
});
