import { describe, expect, it } from "vitest";
import {
  type AiTitleCandidate,
  aiTitleRefusal,
  changedWordCount,
  fewestChangedWords,
  fitAiTitle,
  isSupplierText,
  requiredTitleWords,
} from "./listing-ai-title.ts";

const SOURCE = "Kit 10 Panos de Prato Algodão Feminino Floral 40x60cm";

function candidate(title: string, overrides: Partial<AiTitleCandidate> = {}): AiTitleCandidate {
  return {
    title,
    sourceTitle: SOURCE,
    brand: null,
    sheetFacts: [],
    otherTitles: [],
    ...overrides,
  };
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

  it("accepts the supplier's words in another order, the natural rewrite of a short name", () => {
    const refusal = aiTitleRefusal({
      title: "Tênis Feminino Casual",
      sourceTitle: "Tênis Casual Feminino",
      brand: null,
      sheetFacts: [],
      otherTitles: [],
    });

    expect(refusal).toBeNull();
  });

  it.each([
    ["another colour", "Tênis Feminino Casual Azul 36"],
    ["one more colour", "Tênis Feminino Casual Rosa e Branco 36"],
    ["no colour", "Tênis Feminino Casual Leve 36"],
  ])("refuses a title of a pink shoe with %s", (_case, title) => {
    const refusal = aiTitleRefusal({
      title,
      sourceTitle: "Tênis Casual Feminino Rosa 36",
      brand: null,
      sheetFacts: ["Azul"],
      otherTitles: [],
    });

    expect(refusal).toBe("color_changed");
  });

  it("keeps a colour written in another gender", () => {
    const refusal = aiTitleRefusal({
      title: "Boné Trucker na Cor Preta",
      sourceTitle: "Boné Trucker Preto",
      brand: null,
      sheetFacts: [],
      otherTitles: [],
    });

    expect(refusal).toBeNull();
  });

  it.each([
    [["Preto"], null],
    [[], "color_changed"],
  ])(
    "adds a colour to a title without one only from the product sheet %j",
    (sheetFacts, expected) => {
      const refusal = aiTitleRefusal({
        title: "Tênis Feminino Casual Preto",
        sourceTitle: "Tênis Casual Feminino",
        brand: null,
        sheetFacts,
        otherTitles: [],
      });

      expect(refusal).toBe(expected);
    },
  );

  it("refuses the supplier's title even with other case, accents or punctuation", () => {
    const refusal = aiTitleRefusal({
      title: "TENIS CASUAL - FEMININO",
      sourceTitle: "Tênis Casual Feminino",
      brand: null,
      sheetFacts: [],
      otherTitles: [],
    });

    expect(refusal).toBe("same_as_supplier");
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

describe("changedWordCount", () => {
  it("counts one when a single word is replaced", () => {
    const count = changedWordCount(
      "Vestido Midi Feminino Canelado",
      "Vestido Longo Feminino Canelado",
    );

    expect(count).toBe(1);
  });

  it("ignores connectors, order, case and accents", () => {
    const count = changedWordCount("Calça de Linho Feminina", "feminina calca com linho");

    expect(count).toBe(0);
  });

  it("counts on the side with more new words", () => {
    const count = changedWordCount("Garrafa Térmica 1L", "Garrafa Térmica Inox 1L Café Chá");

    expect(count).toBe(3);
  });
});

describe("fewestChangedWords", () => {
  it("returns the closest title's count", () => {
    const others = ["Bolsa Infantil Menina Rosa", "Bolsa Infantil Menina Azul Glitter"];

    expect(fewestChangedWords("Bolsa Infantil Menina Lilás", others)).toBe(1);
  });

  it("is endless when there is nothing to compare with", () => {
    expect(fewestChangedWords("Bolsa Infantil Menina Lilás", [])).toBe(Infinity);
  });
});

describe("requiredTitleWords", () => {
  it("names the product type, numbers and gender words as the supplier wrote them", () => {
    expect(requiredTitleWords(SOURCE, null)).toEqual(["10", "Panos", "Feminino", "40x60cm"]);
  });

  it("adds the brand only when the supplier's title has it", () => {
    const source = "Fone Bluetooth 5.3 Lenovo LP40";

    expect(requiredTitleWords(source, "Lenovo")).toEqual(["Fone", "5.3", "LP40", "Lenovo"]);
    expect(requiredTitleWords(source, "Xiaomi")).toEqual(["Fone", "5.3", "LP40"]);
  });

  it("splits a measure at a symbol no title may carry", () => {
    expect(requiredTitleWords("Tapete Antiderrapante 40*60cm", null)).toEqual([
      "Tapete",
      "40",
      "60cm",
    ]);
  });

  it("asks for no brand when it is only 'Sem marca'", () => {
    expect(requiredTitleWords("Caneca Porcelana 300ml Sem Marca", "Sem marca")).toEqual([
      "Caneca",
      "300ml",
    ]);
  });
});

describe("fitAiTitle", () => {
  it("cuts a long title at a whole word without a connector left at the end", () => {
    const title = "Conjunto Feminino Alfaiataria Linho Calça Pantalona e Sobretudo";

    expect(fitAiTitle(title)).toBe("Conjunto Feminino Alfaiataria Linho Calça Pantalona");
  });

  it("keeps the last letter of a title that already fits", () => {
    const title = "Sérum Facial Hidratante com Vitamina E";

    expect(fitAiTitle(title)).toBe(title);
  });

  it("keeps a title that already fits", () => {
    expect(fitAiTitle("Bolsa Infantil Menina Unicórnio")).toBe("Bolsa Infantil Menina Unicórnio");
  });
});
