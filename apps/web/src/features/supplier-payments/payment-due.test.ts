import { describe, expect, it } from "vitest";
import { isParcelPaymentDue, isSupplierPaymentDue } from "./payment-due";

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

describe("isParcelPaymentDue", () => {
  const unpaid = {
    badge: { kind: "waiting" },
    catalogKind: "supplier",
    shipmentStatus: "accepted",
    orderStatus: "paid",
    hasPayableAmount: true,
  } as const;

  it("is due on a buyer-paid order whose supplier still waits for the reseller", () => {
    expect(isParcelPaymentDue(unpaid)).toBe(true);
  });

  it("is not due once the supplier is paid", () => {
    expect(
      isParcelPaymentDue({
        ...unpaid,
        badge: { kind: "paid", paidAt: "2026-12-15T12:00:00Z", method: "PIX" },
      }),
    ).toBe(false);
  });

  it("is not due before the buyer pays", () => {
    expect(isParcelPaymentDue({ ...unpaid, orderStatus: "pending" })).toBe(false);
  });

  it("is not due on a cancelled sale", () => {
    expect(isParcelPaymentDue({ ...unpaid, orderStatus: "cancelled" })).toBe(false);
  });

  it.each(["shipped", "delivered"] as const)("is still due on a %s parcel never paid", (status) => {
    expect(isParcelPaymentDue({ ...unpaid, shipmentStatus: status, orderStatus: status })).toBe(
      true,
    );
  });

  it.each(["cancelled", "returned", "not_delivered"] as const)(
    "is not due on a %s parcel",
    (shipmentStatus) => {
      expect(isParcelPaymentDue({ ...unpaid, shipmentStatus })).toBe(false);
    },
  );

  it("is not due on the reseller's own stock", () => {
    expect(isParcelPaymentDue({ ...unpaid, catalogKind: "seller" })).toBe(false);
  });
});
