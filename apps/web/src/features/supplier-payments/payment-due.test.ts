import { describe, expect, it } from "vitest";
import { isSupplierPaymentDue } from "./payment-due";

describe("isSupplierPaymentDue", () => {
  it("is due while the payment waits for the reseller", () => {
    expect(isSupplierPaymentDue({ kind: "waiting" })).toBe(true);
  });

  it("is not due once the supplier is paid", () => {
    expect(
      isSupplierPaymentDue({ kind: "paid", paidAt: "2026-12-15T12:00:00Z", method: "PIX" }),
    ).toBe(false);
  });

  it("is not due while the supplier has no receiving account", () => {
    expect(isSupplierPaymentDue({ kind: "no_account" })).toBe(false);
  });

  it("is not due before the payment is known", () => {
    expect(isSupplierPaymentDue(undefined)).toBe(false);
  });
});
