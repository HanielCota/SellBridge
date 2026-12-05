import { describe, expect, it } from "vitest";
import { supplierRefusalNoticeText } from "./supplier-refusal-notice";

describe("supplierRefusalNoticeText", () => {
  it("tells the supplier which product, in which store, and what its catalog lacks", () => {
    const text = supplierRefusalNoticeText({
      listingTitle: "Batom matte",
      storeName: "Ana Casa & Beleza",
      reason: "Falta no cadastro do fornecedor: Marca.",
    });

    expect(text.subject).toBe("Falta um dado no cadastro: Batom matte");
    expect(text.body).toContain(
      'O anúncio "Batom matte" não foi publicado na loja Ana Casa & Beleza.',
    );
    expect(text.body).toContain("Motivo: Falta no cadastro do fornecedor: Marca.");
  });

  it("keeps the subject within what a conversation holds", () => {
    const text = supplierRefusalNoticeText({
      listingTitle: "x".repeat(300),
      storeName: "Loja",
      reason: "Falta o CEST no cadastro do fornecedor.",
    });

    expect(text.subject.length).toBe(120);
  });
});
