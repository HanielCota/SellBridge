import { describe, expect, test } from "vitest";
import {
  InvalidPaymentFeeError,
  type LateRefundTiming,
  outOfStockCancelAt,
  outOfStockCancelDue,
  PAYMENT_FEE_BASIS_POINTS,
  platformFeeCents,
  type ReforwardPaymentInput,
  reforwardBlockFor,
  shipmentPaymentStatusFrom,
  SUPPLIER_PAY_METHODS,
  supplierPaymentBadge,
  supplierPaymentRefundDueAt,
  supplierPaymentRefundReason,
} from "./shipment-payments.ts";
import type { ShipmentTiming } from "./shipment-delay.ts";

describe("SUPPLIER_PAY_METHODS", () => {
  test("lets resellers pay suppliers only by Pix or credit card, never boleto", () => {
    expect(SUPPLIER_PAY_METHODS).toEqual(["PIX", "CREDIT_CARD"]);
  });
});

describe("PAYMENT_FEE_BASIS_POINTS", () => {
  test("is 4%, so a R$ 100,00 product payment leaves R$ 4,00 to SellBridge", () => {
    const fee = platformFeeCents(10_000, PAYMENT_FEE_BASIS_POINTS);

    expect(PAYMENT_FEE_BASIS_POINTS).toBe(400);
    expect(fee).toBe(400);
  });
});

describe("platformFeeCents", () => {
  test("takes the rate of the amount", () => {
    const fee = platformFeeCents(10_000, 500);

    expect(fee).toBe(500);
  });

  test("rounds half a cent up", () => {
    const fee = platformFeeCents(5990, 250);

    expect(fee).toBe(150);
  });

  test("takes 4% of R$ 59,90 as R$ 2,40, rounding 239,6 cents up", () => {
    const fee = platformFeeCents(5990, 400);

    expect(fee).toBe(240);
  });

  test("takes 4% of R$ 12,34 as R$ 0,49, rounding 49,36 cents down", () => {
    const fee = platformFeeCents(1234, 400);

    expect(fee).toBe(49);
  });

  test("takes nothing from a one-cent payment at 4%", () => {
    const fee = platformFeeCents(1, 400);

    expect(fee).toBe(0);
  });

  test("is zero when the rate is zero", () => {
    const fee = platformFeeCents(5990, 0);

    expect(fee).toBe(0);
  });

  test("accepts the highest rate", () => {
    const fee = platformFeeCents(1000, 3000);

    expect(fee).toBe(300);
  });

  test("throws InvalidPaymentFeeError when the rate is above 30%", () => {
    expect(() => platformFeeCents(1000, 3001)).toThrow(InvalidPaymentFeeError);
  });

  test("throws InvalidPaymentFeeError when the rate is negative", () => {
    expect(() => platformFeeCents(1000, -1)).toThrow(InvalidPaymentFeeError);
  });

  test("throws InvalidPaymentFeeError when the amount is zero", () => {
    expect(() => platformFeeCents(0, 500)).toThrow(InvalidPaymentFeeError);
  });

  test("throws InvalidPaymentFeeError when the amount is not finite", () => {
    expect(() => platformFeeCents(Number.NaN, 500)).toThrow(InvalidPaymentFeeError);
  });
});

describe("shipmentPaymentStatusFrom", () => {
  test("keeps a known status", () => {
    expect(shipmentPaymentStatusFrom("approved")).toBe("approved");
  });

  test("treats an authorized payment as in process", () => {
    expect(shipmentPaymentStatusFrom("authorized")).toBe("in_process");
  });

  test("keeps an unknown status pending, never paid", () => {
    expect(shipmentPaymentStatusFrom("something_new")).toBe("pending");
  });
});

describe("supplierPaymentBadge", () => {
  const paidAt = "2026-11-10T17:32:00.000Z";

  test("shows paid with the date once approved", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "approved", paidAt, method: "pix" },
      supplierReceivesHere: true,
    });

    expect(badge).toEqual({ kind: "paid", paidAt, method: "pix" });
  });

  test("stays paid after the supplier unlinks the account", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "approved", paidAt, method: "pix" },
      supplierReceivesHere: false,
    });

    expect(badge.kind).toBe("paid");
  });

  test("waits while the supplier receives here and nothing was paid", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "rejected", paidAt: null, method: null },
      supplierReceivesHere: true,
    });

    expect(badge).toEqual({ kind: "waiting" });
  });

  test("shows refunded after a refund", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "refunded", paidAt, method: "pix" },
      supplierReceivesHere: true,
    });

    expect(badge).toEqual({ kind: "refunded", refundedAt: null });
  });

  test("dates a refund SellBridge asked for", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "refunded", paidAt, method: "pix", refundRequestedAt: paidAt },
      supplierReceivesHere: true,
    });

    expect(badge).toEqual({ kind: "refunded", refundedAt: paidAt });
  });

  test("shows a refund under way instead of paid once SellBridge asked for it", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "approved", paidAt, method: "pix", refundRequestedAt: paidAt },
      supplierReceivesHere: true,
    });

    expect(badge).toEqual({ kind: "refunding" });
  });

  test("shows the money on its way back once a paid parcel is cancelled", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "approved", paidAt, method: "PIX" },
      supplierReceivesHere: true,
      parcel: { endedWithoutDelivery: true, heldForTeam: false, moneyReleased: false },
    });

    expect(badge).toEqual({ kind: "refunding" });
  });

  test("says the team checks a paid parcel cancelled after the supplier accepted", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "approved", paidAt, method: "PIX" },
      supplierReceivesHere: true,
      parcel: { endedWithoutDelivery: true, heldForTeam: true, moneyReleased: false },
    });

    expect(badge).toEqual({ kind: "held" });
  });

  test("keeps paid once the money went to the supplier, even for a cancelled parcel", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "approved", paidAt, method: "PIX" },
      supplierReceivesHere: true,
      parcel: { endedWithoutDelivery: true, heldForTeam: true, moneyReleased: true },
    });

    expect(badge).toEqual({ kind: "paid", paidAt, method: "PIX" });
  });

  test("shows a payment under review, so nobody pays again meanwhile", () => {
    const badge = supplierPaymentBadge({
      payment: { status: "in_process", paidAt: null, method: "credit_card" },
      supplierReceivesHere: true,
    });

    expect(badge).toEqual({ kind: "reviewing" });
  });

  test("says the supplier has no account when it cannot receive here", () => {
    const badge = supplierPaymentBadge({ payment: null, supplierReceivesHere: false });

    expect(badge).toEqual({ kind: "no_account" });
  });

  test("says paying suppliers is not switched on while SellBridge takes no payments", () => {
    const badge = supplierPaymentBadge({
      payment: null,
      supplierReceivesHere: false,
      paymentsOffered: false,
    });

    expect(badge).toEqual({ kind: "not_offered" });
  });
});

function timing(overrides: Partial<ShipmentTiming> = {}): ShipmentTiming {
  return {
    status: "accepted",
    dispatchDeadlineAt: null,
    estimatedDeliveryAt: null,
    shippedAt: null,
    forwardedAt: new Date("2026-11-10T12:00:00.000Z"),
    acceptWithinHours: 24,
    dispatchWithinHours: 48,
    ...overrides,
  };
}

/** The timing of a refund whose supplier reads the marketplace's own date, or none. */
function refundTiming(overrides: Partial<LateRefundTiming> = {}): LateRefundTiming {
  const parcel = timing(overrides);
  return {
    ...parcel,
    shownDeadlineAt: overrides.shownDeadlineAt ?? parcel.dispatchDeadlineAt,
    cancelRequested: overrides.cancelRequested ?? false,
  };
}

describe("supplierPaymentRefundDueAt", () => {
  test("gives a day after the posting date the supplier reads when it is the later one", () => {
    const parcel = refundTiming({ shownDeadlineAt: new Date("2026-11-16T03:00:00.000Z") });

    const due = supplierPaymentRefundDueAt(parcel, new Date("2026-11-10T12:00:00.000Z"));

    expect(due.toISOString()).toBe("2026-11-18T03:00:00.000Z");
  });

  test("keeps the supplier's own hours when the date it reads comes earlier", () => {
    const parcel = refundTiming({ shownDeadlineAt: new Date("2026-11-10T03:00:00.000Z") });

    const due = supplierPaymentRefundDueAt(parcel, new Date("2026-11-10T12:00:00.000Z"));

    expect(due.toISOString()).toBe("2026-11-13T12:00:00.000Z");
  });

  test("still counts a posting time from the end of its day", () => {
    const parcel = refundTiming({ dispatchDeadlineAt: new Date("2026-11-13T11:10:00.000-03:00") });

    const due = supplierPaymentRefundDueAt(parcel, new Date("2026-11-10T12:00:00.000Z"));

    expect(due.toISOString()).toBe("2026-11-15T03:00:00.000Z");
  });

  test("never brings the refund forward while the buyer's request to cancel is open", () => {
    const paidAt = new Date("2026-11-08T12:00:00.000Z");

    const open = supplierPaymentRefundDueAt(refundTiming({ cancelRequested: true }), paidAt);

    expect(open).toEqual(supplierPaymentRefundDueAt(refundTiming(), paidAt));
  });

  test("gives a day after the end of Mercado Livre's posting date", () => {
    // Mercado Livre dates the deadline at midnight in Brazil: the whole 13th is still on time.
    const parcel = refundTiming({ dispatchDeadlineAt: new Date("2026-11-13T03:00:00.000Z") });

    const due = supplierPaymentRefundDueAt(parcel, new Date("2026-11-10T12:00:00.000Z"));

    expect(due.toISOString()).toBe("2026-11-15T03:00:00.000Z");
  });

  test("gives a day after the supplier's own dispatch time when the marketplace set none", () => {
    const due = supplierPaymentRefundDueAt(refundTiming(), new Date("2026-11-10T12:00:00.000Z"));

    expect(due.toISOString()).toBe("2026-11-13T12:00:00.000Z");
  });

  test("keeps 48 hours after a payment made after the deadline", () => {
    const parcel = refundTiming({ dispatchDeadlineAt: new Date("2026-11-10T03:00:00.000Z") });

    const due = supplierPaymentRefundDueAt(parcel, new Date("2026-11-12T09:00:00.000Z"));

    expect(due.toISOString()).toBe("2026-11-14T09:00:00.000Z");
  });

  test("keeps 48 hours after the payment when the parcel has no deadline at all", () => {
    const parcel = refundTiming({ forwardedAt: null });

    const due = supplierPaymentRefundDueAt(parcel, new Date("2026-11-10T12:00:00.000Z"));

    expect(due.toISOString()).toBe("2026-11-12T12:00:00.000Z");
  });
});

describe("outOfStockCancelDue", () => {
  const paidAt = new Date("2026-11-10T12:00:00.000Z");

  test("cancels as soon as the posting deadline is missed, without an extra day", () => {
    const due = outOfStockCancelDue({
      timing: timing(),
      paidAt,
      now: new Date("2026-11-12T12:00:00.000Z"),
    });

    expect(due).toBe(true);
  });

  test("waits until the posting deadline", () => {
    const due = outOfStockCancelDue({
      timing: timing(),
      paidAt,
      now: new Date("2026-11-12T11:59:59.000Z"),
    });

    expect(due).toBe(false);
  });

  test("keeps the whole day of Mercado Livre's posting date", () => {
    const parcel = timing({ dispatchDeadlineAt: new Date("2026-11-13T03:00:00.000Z") });

    const cancelAt = outOfStockCancelAt(parcel, paidAt);

    expect(cancelAt.toISOString()).toBe("2026-11-14T03:00:00.000Z");
  });

  test("counts a timed posting deadline from the end of its day, as the sweep does", () => {
    const parcel = timing({ dispatchDeadlineAt: new Date("2026-11-13T11:10:00.000-03:00") });

    const cancelAt = outOfStockCancelAt(parcel, paidAt);

    expect(cancelAt.toISOString()).toBe("2026-11-14T03:00:00.000Z");
  });

  test("never cancels earlier than 48 hours after the payment", () => {
    const cancelAt = outOfStockCancelAt(timing(), new Date("2026-11-11T12:00:00.000Z"));

    expect(cancelAt.toISOString()).toBe("2026-11-13T12:00:00.000Z");
  });

  test("never cancels a parcel that already shipped", () => {
    const due = outOfStockCancelDue({
      timing: timing({ status: "shipped" }),
      paidAt,
      now: new Date("2026-12-13T12:00:00.000Z"),
    });

    expect(due).toBe(false);
  });
});

describe("supplierPaymentRefundReason", () => {
  const paidAt = new Date("2026-11-10T12:00:00.000Z");

  test("refunds an unshipped parcel once the refund is due", () => {
    const reason = supplierPaymentRefundReason({
      timing: refundTiming({ status: "ready" }),
      paidAt,
      now: new Date("2026-11-13T12:00:00.000Z"),
    });

    expect(reason).toBe("not_dispatched");
  });

  test("waits while the refund is not due yet", () => {
    const reason = supplierPaymentRefundReason({
      timing: refundTiming({ status: "ready" }),
      paidAt,
      now: new Date("2026-11-13T11:59:59.000Z"),
    });

    expect(reason).toBeNull();
  });

  test("waits for the marketplace while the buyer's request to cancel is open", () => {
    const reason = supplierPaymentRefundReason({
      timing: refundTiming({ status: "ready", cancelRequested: true }),
      paidAt,
      now: new Date("2026-12-13T12:00:00.000Z"),
    });

    expect(reason).toBeNull();
  });

  test("refunds a cancelled parcel at once", () => {
    const reason = supplierPaymentRefundReason({
      timing: refundTiming({ status: "cancelled" }),
      paidAt,
      now: paidAt,
    });

    expect(reason).toBe("cancelled");
  });

  test("refunds a parcel that came back to the supplier", () => {
    const reason = supplierPaymentRefundReason({
      timing: refundTiming({ status: "returned" }),
      paidAt,
      now: paidAt,
    });

    expect(reason).toBe("returned");
  });

  test("never refunds a parcel the carrier failed to deliver", () => {
    const reason = supplierPaymentRefundReason({
      timing: refundTiming({ status: "not_delivered" }),
      paidAt,
      now: new Date("2027-01-01T00:00:00.000Z"),
    });

    expect(reason).toBeNull();
  });

  test("never refunds a shipped parcel, however late", () => {
    const reason = supplierPaymentRefundReason({
      timing: refundTiming({ status: "shipped" }),
      paidAt,
      now: new Date("2027-01-01T00:00:00.000Z"),
    });

    expect(reason).toBeNull();
  });
});

describe("reforwardBlockFor", () => {
  const PAID_AT = new Date("2026-11-20T12:00:00Z");
  const approved: ReforwardPaymentInput = {
    status: "approved",
    refundRequestedAt: null,
    refundFailedAt: null,
    refundHeldAt: null,
    releasedAt: null,
    escrowStatus: "active",
    teamDecision: null,
  };

  test("lets a parcel with no payment be re-forwarded", () => {
    expect(reforwardBlockFor(null)).toBeNull();
  });

  test("lets a parcel whose checkout was never paid be re-forwarded", () => {
    expect(reforwardBlockFor({ ...approved, status: "pending" })).toBeNull();
  });

  test("blocks a held Pix whose refund Asaas refused and the team makes by hand", () => {
    const manual = { ...approved, refundRequestedAt: PAID_AT, refundFailedAt: PAID_AT };

    expect(reforwardBlockFor(manual)).toBe("money_returning");
  });

  test("blocks a paid parcel whose refund was not asked for yet", () => {
    expect(reforwardBlockFor(approved)).toBe("money_returning");
  });

  test("blocks a payment the team still checks after a late cancel", () => {
    expect(reforwardBlockFor({ ...approved, refundHeldAt: PAID_AT })).toBe("held_for_team");
  });

  test("blocks a payment that already went back to the reseller", () => {
    expect(reforwardBlockFor({ ...approved, status: "refunded" })).toBe("money_returned");
  });

  test("lets a parcel whose money Asaas already released be re-forwarded", () => {
    expect(reforwardBlockFor({ ...approved, escrowStatus: "done" })).toBeNull();
  });

  test("lets a held parcel be re-forwarded once the team released its money", () => {
    const released = { ...approved, refundHeldAt: PAID_AT, teamDecision: "release" as const };

    expect(reforwardBlockFor(released)).toBeNull();
  });
});
