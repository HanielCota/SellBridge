import { describe, expect, it } from "vitest";
import { adProductSearch } from "./ad-product-search";

describe("adProductSearch", () => {
  it("starts with the first two words of the ad title", () => {
    expect(adProductSearch("Kit Chinelo Slide Feminino Trançado com Necessaire - Preto")).toBe(
      "Kit Chinelo",
    );
  });

  it("skips loose punctuation and extra spaces", () => {
    expect(adProductSearch("  -  Bolsa   Couro ")).toBe("Bolsa Couro");
  });

  it("is empty for a title without words", () => {
    expect(adProductSearch(" - ")).toBe("");
  });
});
