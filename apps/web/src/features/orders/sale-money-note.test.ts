import { describe, expect, it } from "vitest";
import { saleMoneySentence } from "./sale-money-note";

describe("saleMoneySentence", () => {
  it("says a Shopee sale lands in the reseller's Shopee wallet after delivery", () => {
    const sentence = saleMoneySentence("shopee");

    expect(sentence).toMatch(/^Depois que o comprador receber o pedido/);
    expect(sentence).toContain("na sua carteira da Shopee");
  });

  it("says a Mercado Livre sale lands in the reseller's Mercado Pago account", () => {
    expect(saleMoneySentence("mercado_livre")).toContain("na sua conta do Mercado Pago");
  });

  it("says SellBridge does not hold the sale money", () => {
    expect(saleMoneySentence("tiktok_shop")).toMatch(/O SellBridge não segura esse dinheiro\.$/);
  });
});
