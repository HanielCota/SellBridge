import { describe, expect, it } from "vitest";
import { type AiTitleCandidate, aiTitleRefusal, isSupplierText } from "./listing-ai-title.ts";

const SOURCE = "Kit 10 Panos de Prato Algodão Feminino Floral 40x60cm";

function candidate(title: string, overrides: Partial<AiTitleCandidate> = {}): AiTitleCandidate {
  return { title, sourceTitle: SOURCE, brand: null, otherTitles: [], ...overrides };
}

describe("aiTitleRefusal", () => {
  it("accepts a rewrite that keeps the facts in other words", () => {
    const refusal = aiTitleRefusal(
      candidate("Jogo com 10 Panos de Prato Floral Feminino Algodão 40x60cm"),
    );

    expect(refusal).toBe(null);
  });

  it("refuses a title longer than Mercado Livre's 60 characters", () => {
    const title = "Panos de Prato Floral Feminino em Algodão Macio Kit 10 Unidades 40x60cm";

    expect(aiTitleRefusal(candidate(title))).toBe("length");
  });

  it("refuses the supplier's own words in another order", () => {
    const title = "Panos de Prato Kit 10 Algodão Feminino Floral 40x60cm";

    expect(aiTitleRefusal(candidate(title))).toBe("same_as_supplier");
  });

  it("refuses a title another reseller already uses for the product", () => {
    const other = "Jogo com 10 Panos de Prato Floral Feminino Algodão 40x60cm";

    const refusal = aiTitleRefusal(candidate(other, { otherTitles: [other.toUpperCase()] }));

    expect(refusal).toBe("same_as_other_reseller");
  });

  it("refuses a title that drops or changes a number", () => {
    expect(aiTitleRefusal(candidate("Panos de Prato Floral Feminino Algodão 40x60cm"))).toBe(
      "number_changed",
    );
    expect(aiTitleRefusal(candidate("Panos de Prato Floral Feminino Algodão Kit 12 40x60cm"))).toBe(
      "number_changed",
    );
  });

  it("refuses a title that loses the brand the supplier wrote", () => {
    const branded = { sourceTitle: "Tênis Casual Couro Masculino Ápice Preto", brand: "Ápice" };

    const refusal = aiTitleRefusal(candidate("Tênis Masculino Casual de Couro Preto", branded));

    expect(refusal).toBe("brand_missing");
  });

  it("does not ask for a brand that is only 'Sem marca'", () => {
    const unbranded = { sourceTitle: "Tênis Casual Couro Masculino Preto", brand: "Sem marca" };

    const refusal = aiTitleRefusal(
      candidate("Tênis Masculino de Couro Casual na Cor Preta", unbranded),
    );

    expect(refusal).toBe(null);
  });

  it("refuses a title without the product type", () => {
    const refusal = aiTitleRefusal(candidate("Kit 10 Toalhas Floral Feminino Algodão 40x60cm"));

    expect(refusal).toBe("main_word_missing");
  });

  it("refuses a title that changes the gender", () => {
    const refusal = aiTitleRefusal(
      candidate("Jogo com 10 Panos de Prato Floral Masculino Algodão 40x60cm"),
    );

    expect(refusal).toBe("gender_changed");
  });

  it("refuses promises and words the marketplace moderates", () => {
    expect(
      aiTitleRefusal(candidate("Panos de Prato Floral Feminino Original Kit 10 40x60cm")),
    ).toBe("forbidden_word");
    expect(
      aiTitleRefusal(candidate("Panos Prato Feminino Floral Frete Grátis Kit 10 40x60cm")),
    ).toBe("forbidden_word");
  });

  it("refuses contact details and symbols", () => {
    expect(aiTitleRefusal(candidate("Panos de Prato Feminino Kit 10 40x60cm @lojaflor"))).toBe(
      "symbol",
    );
    expect(aiTitleRefusal(candidate("Panos de Prato Feminino Floral Kit 10 40x60cm 🌸"))).toBe(
      "symbol",
    );
  });
});

describe("isSupplierText", () => {
  it("preserves a deliberate edit that keeps only the beginning of the supplier title", () => {
    expect(isSupplierText("Kit 10 Panos de Prato Algodão Feminino", SOURCE)).toBe(false);
  });

  it("treats the supplier's text without its emojis as the supplier's", () => {
    expect(isSupplierText("Pano macio para a cozinha", "Pano macio 🌸 para a cozinha")).toBe(true);
  });

  it("keeps a title the reseller or the AI wrote", () => {
    expect(isSupplierText("Panos de Prato Floral Kit 10", SOURCE)).toBe(false);
  });
});
