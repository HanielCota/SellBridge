import { describe, expect, it } from "vitest";
import { displayBuyerName } from "./buyer-name";

describe("displayBuyerName", () => {
  it("keeps a name the marketplace gave", () => {
    expect(displayBuyerName("Ana Souza", "shopee")).toBe("Ana Souza");
  });

  it("explains that Shopee hides the name and it is on the label", () => {
    expect(displayBuyerName(null, "shopee")).toBe("Nome na etiqueta (a Shopee esconde)");
  });

  it("says the name is on the label only for other marketplaces", () => {
    expect(displayBuyerName(null, "mercado_livre")).toBe("Nome só na etiqueta");
    expect(displayBuyerName(null)).toBe("Nome só na etiqueta");
  });
});
