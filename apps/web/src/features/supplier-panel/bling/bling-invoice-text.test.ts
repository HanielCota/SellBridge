import { describe, expect, it } from "vitest";
import { enableInvoicingDescription } from "./bling-invoice-text";

describe("enableInvoicingDescription", () => {
  it("names the remessa and the sale to the reseller in venda à ordem", () => {
    const text = enableInvoicingDescription("on_behalf");

    expect(text).toContain("a remessa, que vai na caixa, e a venda para o revendedor");
    expect(text).not.toMatch(/^[^.]*com o comprador como destinatário/);
  });

  it("says venda à ordem stops by choosing the direct note, since it has no switch", () => {
    const text = enableInvoicingDescription("on_behalf");

    expect(text).toContain("escolha “No nome do revendedor”");
    expect(text).not.toContain("voltar a chave");
  });

  it("tells the supplier the note is made out to the reseller, with the buyer only as delivery", () => {
    const text = enableInvoicingDescription("direct");

    expect(text).toContain("no nome do revendedor");
    expect(text).not.toContain("comprador como destinatário");
  });
});
