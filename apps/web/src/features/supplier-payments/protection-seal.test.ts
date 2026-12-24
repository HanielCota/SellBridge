import { describe, expect, test } from "vitest";
import { protectionSealText, showsProtectionSeal } from "./protection-seal";

const refunding = { kind: "refunding" } as const;

describe("showsProtectionSeal", () => {
  test("keeps the seal while Asaas still holds a refund the team makes by hand", () => {
    const shown = showsProtectionSeal({
      protectedPayment: true,
      canPay: false,
      badge: refunding,
      manualRefund: { releasedToSupplier: false },
    });

    expect(shown).toBe(true);
  });

  test("drops the seal once Asaas released the money to the supplier", () => {
    const shown = showsProtectionSeal({
      protectedPayment: true,
      canPay: false,
      badge: refunding,
      manualRefund: { releasedToSupplier: true },
    });

    expect(shown).toBe(false);
  });

  test("drops the seal once the money came back", () => {
    const shown = showsProtectionSeal({
      protectedPayment: true,
      canPay: false,
      badge: { kind: "refunded", refundedAt: null },
      manualRefund: null,
    });

    expect(shown).toBe(false);
  });

  test("promises nothing on an unpaid parcel that cannot be paid now", () => {
    const unpaid = {
      protectedPayment: true,
      badge: { kind: "waiting" },
      manualRefund: null,
    } as const;

    expect(showsProtectionSeal({ ...unpaid, canPay: false })).toBe(false);
    expect(showsProtectionSeal({ ...unpaid, canPay: true })).toBe(true);
  });

  test("says how long the money still waits once the parcel was delivered", () => {
    const paid = { kind: "paid", paidAt: "2026-12-23T12:00:00Z", method: "PIX" } as const;

    expect(protectionSealText(paid, true)).toBe(
      "Pagamento protegido: liberado ao fornecedor 7 dias depois da entrega",
    );
  });

  test("no longer promises a delivery once the parcel was cancelled", () => {
    expect(protectionSealText(refunding, false)).toBe(
      "Pagamento protegido: o valor está guardado e não foi para o fornecedor",
    );
  });

  test("drops the seal once the money went to the supplier", () => {
    const shown = showsProtectionSeal({
      protectedPayment: true,
      canPay: false,
      badge: { kind: "paid", paidAt: "2026-11-21T12:00:00.000Z", method: "PIX" },
      manualRefund: null,
      moneyReleased: true,
    });

    expect(shown).toBe(false);
  });
});
