import { describe, expect, it } from "vitest";
import { typedSaleConsequences } from "./typed-sale-consequences";

describe("typedSaleConsequences", () => {
  it("names the suppliers whose parcel leaves the queue", () => {
    const [first] = typedSaleConsequences({
      marketplace: "shopee",
      supplierNames: ["Casa Boa", "Loja Sul"],
    });

    expect(first).toBe("O envio sai da fila de Casa Boa e Loja Sul, com o aviso para não enviar.");
  });

  it("says nothing of a parcel when none is with a supplier", () => {
    const lines = typedSaleConsequences({ marketplace: "shopee", supplierNames: [] });

    expect(lines.join(" ")).not.toContain("envio");
  });

  it("says the sale on the marketplace stays as it is", () => {
    const lines = typedSaleConsequences({ marketplace: "tiktok_shop", supplierNames: [] });

    expect(lines).toContain("Nada muda no TikTok Shop: a venda de lá continua como está.");
  });
});
