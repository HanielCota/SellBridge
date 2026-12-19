import { describe, expect, it } from "vitest";
import { bannedItemMessage, type ShopeeItemViolation } from "./item-violation.ts";

const NOW = new Date("2026-12-19T12:00:00Z");

function violationWith(overrides: Partial<ShopeeItemViolation>): ShopeeItemViolation {
  return {
    type: "Prohibited Listing",
    reason: "License Reason",
    suggestion: "Upload license",
    fixDeadline: null,
    ...overrides,
  };
}

describe("bannedItemMessage", () => {
  it.each([
    ["Prohibited Listing", "produto proibido na Shopee"],
    ["Counterfeit and IP Infringement", "falsificação ou uso de marca sem autorização"],
    ["Spam", "anúncio repetido ou com informação enganosa"],
    ["Inappropriate Image", "foto não permitida pela Shopee"],
    ["Insufficient Information", "faltam informações no anúncio"],
    ["Mall Listing Improvement", "o anúncio precisa de ajustes para a Shopee Mall"],
    ["Other Listing Improvement", "o anúncio precisa de ajustes"],
  ])("names the Shopee violation type %s in the reseller's words", (type, label) => {
    const message = bannedItemMessage(violationWith({ type }), NOW);

    expect(message).toContain(`Tipo de problema: ${label}.`);
  });

  it("leaves out the type line when Shopee sends a type outside its documented list", () => {
    const message = bannedItemMessage(violationWith({ type: "Brand New Type" }), NOW);

    expect(message).not.toContain("Tipo de problema");
    expect(message).not.toContain("Brand New Type");
  });

  it("leaves out a deadline that already passed", () => {
    const fixDeadline = new Date("2026-12-18T12:00:00Z");

    const message = bannedItemMessage(violationWith({ fixDeadline }), NOW);

    expect(message).not.toContain("Prazo");
  });

  it("leaves out Shopee's texts when they are empty", () => {
    const message = bannedItemMessage(violationWith({ reason: "", suggestion: "" }), NOW);

    expect(message).toBe(
      [
        "A Shopee bloqueou este anúncio e ele saiu do ar.",
        "Tipo de problema: produto proibido na Shopee.",
        "Para vender o produto de novo, exclua esta publicação e publique de novo seguindo o que a Shopee pede.",
      ].join("\n"),
    );
  });
});
