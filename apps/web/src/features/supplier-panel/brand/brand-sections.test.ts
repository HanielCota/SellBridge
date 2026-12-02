import { describe, expect, it } from "vitest";
import { brandSectionOf, errorCountsBySection } from "./brand-sections";

describe("brandSectionOf", () => {
  it("opens the invoice tab when the address asks for it", () => {
    expect(brandSectionOf("nota-fiscal")).toBe("nota-fiscal");
  });

  it("opens the brand tab for anything else", () => {
    expect(brandSectionOf(undefined)).toBe("marca");
    expect(brandSectionOf("outra")).toBe("marca");
  });
});

describe("errorCountsBySection", () => {
  it("counts the invoice fields apart from the brand fields", () => {
    const errors = {
      name: ["Informe o nome"],
      fiscalCnpj: ["CNPJ inválido"],
      fiscalCep: ["Informe o CEP"],
    };

    expect(errorCountsBySection(errors)).toEqual({ marca: 1, "nota-fiscal": 2 });
  });

  it("counts nothing without errors", () => {
    expect(errorCountsBySection({})).toEqual({ marca: 0, "nota-fiscal": 0 });
  });
});
