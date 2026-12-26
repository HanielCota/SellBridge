import { formatCents } from "@sellbridge/shared/money";
import { describe, expect, test } from "vitest";
import { resellerRefundText } from "./refund-copy";

const AMOUNT = formatCents(5990);

describe("resellerRefundText", () => {
  test("says why and how much is coming back while the refund is under way", () => {
    const text = resellerRefundText({
      badge: { kind: "refunding" },
      refund: { reason: "not_dispatched", failed: false },
      amountCents: 5990,
    });

    expect(text).toBe(
      `O fornecedor não postou o envio no prazo. Estamos devolvendo ${AMOUNT} para você pelo Mercado Pago.`,
    );
  });

  test("tells the reseller the team takes over when Mercado Pago refuses the refund", () => {
    const text = resellerRefundText({
      badge: { kind: "refunding" },
      refund: { reason: "cancelled", failed: true },
      amountCents: 5990,
    });

    expect(text).toBe(
      `O envio foi cancelado. O Mercado Pago não aceitou devolver ${AMOUNT}. Nossa equipe já foi avisada e vai falar com você.`,
    );
  });

  test("never names Asaas to the reseller, in any refund state", () => {
    const states = [
      { badge: { kind: "refunded" as const, refundedAt: null }, refund: null },
      {
        badge: { kind: "refunded" as const, refundedAt: null },
        refund: { reason: "cancelled" as const, failed: false },
      },
      {
        badge: { kind: "refunding" as const },
        refund: { reason: "cancelled" as const, failed: true },
      },
      {
        badge: { kind: "refunding" as const },
        refund: { reason: "cancelled" as const, failed: false },
      },
    ];

    const texts = states.map((state) =>
      resellerRefundText({ ...state, amountCents: 5990, provider: "asaas", paymentMethod: "PIX" }),
    );

    expect(texts).toEqual([
      "O pagamento voltou para você.",
      `O envio foi cancelado. Devolvemos ${AMOUNT} para você.`,
      `O envio foi cancelado. Não conseguimos devolver ${AMOUNT} automaticamente. Nossa equipe já foi avisada e vai falar com você.`,
      `O envio foi cancelado. Estamos devolvendo ${AMOUNT} para você por Pix. Se a devolução não sair sozinha, a equipe do SellBridge cuida dela.`,
    ]);
  });

  test("says the team gives the money back and how to ask, with the last day", () => {
    const text = resellerRefundText({
      badge: { kind: "refunding" },
      refund: { reason: "cancelled", failed: true },
      amountCents: 5990,
      provider: "asaas",
      manualRefund: { ticketId: null, askUntil: "2026-12-20T15:00:00.000Z" },
      now: new Date("2026-11-20T15:00:00.000Z"),
    });

    expect(text).toBe(
      `O envio foi cancelado. Quem devolve os ${AMOUNT} é a equipe do SellBridge. Peça a devolução pelo botão abaixo: o prazo vai até 20 de dez., e depois dessa data o valor é liberado ao fornecedor.`,
    );
  });

  test("says the team settles with the supplier once Asaas released the money", () => {
    const text = resellerRefundText({
      badge: { kind: "refunding" },
      refund: { reason: "cancelled", failed: true },
      amountCents: 5990,
      provider: "asaas",
      manualRefund: { ticketId: null, askUntil: "2026-12-20T02:59:59.999Z" },
      now: new Date("2026-12-21T15:00:00.000Z"),
    });

    expect(text).toBe(
      `O envio foi cancelado. Quem devolve os ${AMOUNT} é a equipe do SellBridge. O valor já foi liberado ao fornecedor, então a equipe acerta a devolução com ele. Peça pelo botão abaixo.`,
    );
  });

  test("sends the reseller to the ticket already open about the order, whatever it is about", () => {
    const text = resellerRefundText({
      badge: { kind: "refunding" },
      refund: { reason: "cancelled", failed: true },
      amountCents: 5990,
      provider: "asaas",
      manualRefund: { ticketId: "8d0c0a52-3b4f-4bb0-9a49-2f1f5d1f7c11", askUntil: null },
    });

    expect(text).toBe(
      `O envio foi cancelado. Quem devolve os ${AMOUNT} é a equipe do SellBridge. Você já tem um chamado aberto sobre este pedido: peça a devolução por lá.`,
    );
  });

  test("confirms the money came back", () => {
    const text = resellerRefundText({
      badge: { kind: "refunded", refundedAt: "2026-11-15T13:00:00.000Z" },
      refund: { reason: "returned", failed: false },
      amountCents: 5990,
    });

    expect(text).toBe(
      `O envio voltou para o fornecedor. Devolvemos ${AMOUNT} para você pelo Mercado Pago.`,
    );
  });

  test("keeps the old sentence for a refund the supplier made on its own", () => {
    const text = resellerRefundText({
      badge: { kind: "refunded", refundedAt: null },
      refund: null,
      amountCents: 5990,
    });

    expect(text).toBe("O pagamento voltou para você no Mercado Pago.");
  });

  test("says nothing while the parcel is paid and stays paid", () => {
    const text = resellerRefundText({
      badge: { kind: "paid", paidAt: "2026-11-15T13:00:00.000Z", method: "pix" },
      refund: null,
      amountCents: 5990,
    });

    expect(text).toBeNull();
  });

  test("tells a card payer the money goes back to the card and when the bill shows it", () => {
    const text = resellerRefundText({
      badge: { kind: "refunding" },
      refund: { reason: "cancelled", failed: false },
      amountCents: 5990,
      provider: "asaas",
      paymentMethod: "CREDIT_CARD",
    });

    expect(text).toBe(
      `O envio foi cancelado. Estamos devolvendo ${AMOUNT} no seu cartão. O estorno aparece na fatura do cartão em até 10 dias úteis, ou na fatura seguinte se a atual já fechou.`,
    );
  });

  test("tells a Pix payer the team steps in if Asaas does not give it back", () => {
    const text = resellerRefundText({
      badge: { kind: "refunding" },
      refund: { reason: "cancelled", failed: false },
      amountCents: 5990,
      provider: "asaas",
      paymentMethod: "PIX",
    });

    expect(text).toContain("por Pix. Se a devolução não sair sozinha");
  });

  test("says the team checks with the supplier before the money moves", () => {
    const text = resellerRefundText({
      badge: { kind: "held" },
      refund: null,
      amountCents: 5990,
      provider: "asaas",
    });

    expect(text).toContain("A equipe do SellBridge confere com ele");
  });

  test("says the team checks where the product is when the sale was cancelled after the delivery", () => {
    const text = resellerRefundText({
      badge: { kind: "held" },
      refund: null,
      amountCents: 5990,
      provider: "asaas",
      delivered: true,
    });

    expect(text).toContain("confere se o produto voltou para o fornecedor");
  });
});
