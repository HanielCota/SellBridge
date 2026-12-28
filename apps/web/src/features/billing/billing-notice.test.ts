import { describe, expect, it } from "vitest";
import { billingNoticeCopy } from "./billing-notice";

describe("billingNoticeCopy", () => {
  it("names the last day of the grace in Brasília time", () => {
    // 02:00 UTC on the 24th is still the 23rd in São Paulo.
    const copy = billingNoticeCopy({ kind: "past_due", accessUntil: "2026-10-24T02:00:00.000Z" });
    expect(copy).toEqual({
      title: "Mensalidade em aberto",
      description: "Pague a mensalidade até 23/10/2026 para manter o seu plano.",
      tone: "danger",
    });
  });

  it("names the last whole day of a grace that ends at midnight in Brasília", () => {
    const copy = billingNoticeCopy({ kind: "past_due", accessUntil: "2026-12-30T03:00:00.000Z" });

    expect(copy.description).toBe("Pague a mensalidade até 29/12/2026 para manter o seu plano.");
  });

  it("explains what continues after the grace period", () => {
    expect(billingNoticeCopy({ kind: "payment_failed" })).toEqual({
      title: "A mensalidade não foi paga",
      description:
        "Seus anúncios e envios em andamento continuam. Pague a mensalidade em aberto para operar novas vendas.",
      tone: "danger",
    });
  });

  it("shows the entry subscription price when the free sales are used", () => {
    const copy = billingNoticeCopy({ kind: "free_sales_exhausted" });

    expect(copy.title).toBe("Você usou as 20 vendas gratuitas");
    expect(copy.description).toContain("Essencial por R$ 49,90 por mês");
  });

  it("tells the reseller the store already used the free sales in another account", () => {
    const copy = billingNoticeCopy({ kind: "store_free_sales_used" });

    expect(copy.title).toBe("Esta loja já usou as vendas grátis em outra conta do SellBridge");
    expect(copy.description).toBe("Para continuar vendendo, escolha um plano em Assinatura.");
  });

  it("asks an account without a plan to choose one", () => {
    expect(billingNoticeCopy({ kind: "no_plan" })).toMatchObject({
      title: "Escolha seu plano",
      tone: "info",
    });
  });

  it("names the last whole day of the transition", () => {
    // Ends at midnight in São Paulo on 31/12: the 30th is the last day with access.
    const copy = billingNoticeCopy({
      kind: "transition",
      until: "2026-12-31T03:00:00.000Z",
      endingSoon: false,
    });
    expect(copy).toEqual({
      title: "Escolha seu plano até 30/12/2026",
      description:
        "Até lá tudo continua como está. Depois, para conectar lojas e publicar, é preciso um plano.",
      tone: "info",
    });
  });

  it("tells a courtesy account its last day and that nothing on air is lost", () => {
    const copy = billingNoticeCopy({ kind: "courtesy_ending", until: "2027-03-01T03:00:00.000Z" });

    expect(copy).toEqual({
      title: "Seu plano por cortesia vale até 28/02/2027",
      description:
        "Depois, para conectar lojas e publicar, escolha um plano. O que está no ar continua.",
      tone: "info",
    });
  });

  it("warns in the last days of the transition", () => {
    const copy = billingNoticeCopy({
      kind: "transition",
      until: "2026-12-31T03:00:00.000Z",
      endingSoon: true,
    });
    expect(copy.tone).toBe("danger");
  });
});
