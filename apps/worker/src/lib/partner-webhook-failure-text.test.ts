import { describe, expect, it } from "vitest";
import { partnerFailureText, type PartnerFailure } from "./partner-webhook-failure-text.ts";

const refusedLink: PartnerFailure = {
  partnerName: "Loja Pronta",
  type: "account.linked",
  statusCode: 400,
  error: "HTTP 400",
  attempts: 6,
  gaveUp: true,
};

describe("partnerFailureText", () => {
  it("names the partner, the event and the code, and says SellBridge gave up", () => {
    const text = partnerFailureText(refusedLink);

    expect(text).toBe(
      'Loja Pronta recusou o aviso "conta ligada" (account.linked) com o código 400. O SellBridge tentou 6 vezes e desistiu: este aviso não será mais enviado.',
    );
  });

  it("says SellBridge tries again while attempts remain", () => {
    const text = partnerFailureText({ ...refusedLink, attempts: 1, gaveUp: false });

    expect(text).toContain("O SellBridge tentou 1 vez e vai tentar de novo.");
  });

  it("explains a partner that did not answer in time", () => {
    const text = partnerFailureText({ ...refusedLink, statusCode: null, error: "timeout" });

    expect(text).toContain(
      'não recebeu o aviso "conta ligada" (account.linked): o tempo de espera acabou',
    );
  });

  it("keeps the network error code when the partner could not be reached", () => {
    const text = partnerFailureText({ ...refusedLink, statusCode: null, error: "ECONNREFUSED" });

    expect(text).toContain("falha de conexão (ECONNREFUSED)");
  });

  it("shows the raw type of an event it has no words for", () => {
    const text = partnerFailureText({ ...refusedLink, type: "store.renamed" });

    expect(text).toContain('recusou o aviso "store.renamed" com o código 400');
  });

  it("falls back to a generic partner when the key has no name", () => {
    const text = partnerFailureText({ ...refusedLink, partnerName: "  " });

    expect(text.startsWith("O parceiro recusou")).toBe(true);
  });
});
