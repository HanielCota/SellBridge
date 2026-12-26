import { describe, expect, test } from "vitest";
import {
  escrowActionFor,
  escrowNeedsAttention,
  escrowReleaseDueAt,
  returnRefundShares,
  type EscrowHoldState,
} from "./escrow-release.ts";

const DELIVERED_AT = new Date("2026-12-01T15:00:00Z");
const PAID_AT = new Date("2026-11-25T12:00:00Z");
const EXPIRES_AT = new Date(PAID_AT.getTime() + 30 * 24 * 3600_000);

function heldState(overrides: Partial<EscrowHoldState> = {}): EscrowHoldState {
  return {
    shipmentStatus: "delivered",
    deliveredAt: DELIVERED_AT,
    hasOpenReturnClaim: false,
    returnCredit: null,
    cancelledMaybePosted: false,
    cancelledAfterDelivery: false,
    returnReview: null,
    hasChargeback: false,
    teamDecision: null,
    escrow: { status: "active", expiresAt: EXPIRES_AT },
    now: new Date("2026-12-08T15:00:00Z"),
    ...overrides,
  };
}

describe("escrowReleaseDueAt", () => {
  test("is seven days after the confirmed delivery", () => {
    const dueAt = escrowReleaseDueAt(DELIVERED_AT);

    expect(dueAt.toISOString()).toBe("2026-12-08T15:00:00.000Z");
  });

  test("adds the days a return review lasted", () => {
    const dueAt = escrowReleaseDueAt(DELIVERED_AT, {
      startedAt: new Date("2026-12-03T15:00:00Z"),
      endedAt: new Date("2026-12-13T15:00:00Z"),
    });

    expect(dueAt.toISOString()).toBe("2026-12-18T15:00:00.000Z");
  });

  test("does not count the days a review ran before the delivery", () => {
    const dueAt = escrowReleaseDueAt(DELIVERED_AT, {
      startedAt: new Date("2026-11-28T15:00:00Z"),
      endedAt: new Date("2026-12-02T15:00:00Z"),
    });

    expect(dueAt.toISOString()).toBe("2026-12-09T15:00:00.000Z");
  });
});

describe("escrowActionFor", () => {
  test("releases once seven days have passed since the delivery", () => {
    const action = escrowActionFor(heldState());

    expect(action).toEqual({ kind: "release" });
  });

  test("waits until the seventh day after the delivery", () => {
    const action = escrowActionFor(heldState({ now: new Date("2026-12-08T14:59:59Z") }));

    expect(action).toEqual({
      kind: "wait",
      reason: "release_delay",
      until: new Date("2026-12-08T15:00:00Z"),
    });
  });

  test("keeps the money on the seventh day while the marketplace reviews a return", () => {
    const returnReview = { startedAt: new Date("2026-12-03T15:00:00Z"), endedAt: null };

    const action = escrowActionFor(heldState({ returnReview }));

    expect(action).toEqual({ kind: "paused", reason: "return_review" });
  });

  test("goes on from where the delay stopped once the review ends", () => {
    const returnReview = {
      startedAt: new Date("2026-12-03T15:00:00Z"),
      endedAt: new Date("2026-12-06T15:00:00Z"),
    };

    const stillWaiting = escrowActionFor(heldState({ returnReview }));
    const due = escrowActionFor(heldState({ returnReview, now: new Date("2026-12-11T15:00:00Z") }));

    expect(stillWaiting).toEqual({
      kind: "wait",
      reason: "release_delay",
      until: new Date("2026-12-11T15:00:00Z"),
    });
    expect(due).toEqual({ kind: "release" });
  });

  test("waits while the parcel is still on its way", () => {
    const action = escrowActionFor(heldState({ shipmentStatus: "shipped", deliveredAt: null }));

    expect(action).toEqual({ kind: "wait", reason: "not_delivered_yet", until: null });
  });

  test("does not release a delivered parcel without a confirmed delivery date", () => {
    const action = escrowActionFor(heldState({ deliveredAt: null }));

    expect(action).toEqual({ kind: "wait", reason: "not_delivered_yet", until: null });
  });

  test("waits for the guarantee when a card payment is not held yet", () => {
    const action = escrowActionFor(heldState({ escrow: null }));

    expect(action).toEqual({ kind: "wait", reason: "escrow_not_started", until: null });
  });

  test.each(["cancelled", "not_delivered", "returned"] as const)(
    "refunds the reseller when the parcel is %s",
    (shipmentStatus) => {
      const action = escrowActionFor(heldState({ shipmentStatus, deliveredAt: null }));

      expect(action).toEqual({ kind: "refund", reason: shipmentStatus });
    },
  );

  test("pauses for the team when the reseller cancelled after the supplier accepted", () => {
    const action = escrowActionFor(
      heldState({ shipmentStatus: "cancelled", cancelledMaybePosted: true }),
    );

    expect(action).toEqual({ kind: "paused", reason: "cancelled_after_accept" });
  });

  test("pauses for the team when the sale was cancelled after the delivery", () => {
    const action = escrowActionFor(heldState({ cancelledAfterDelivery: true }));

    expect(action).toEqual({ kind: "paused", reason: "cancelled_after_delivery" });
  });

  test("follows the team's choice on a sale cancelled after the delivery", () => {
    const action = escrowActionFor(
      heldState({ cancelledAfterDelivery: true, teamDecision: "release" }),
    );

    expect(action).toEqual({ kind: "release" });
  });

  test("pauses while a return claim is open", () => {
    const action = escrowActionFor(heldState({ hasOpenReturnClaim: true }));

    expect(action).toEqual({ kind: "paused", reason: "return_claim" });
  });

  test("pauses on a card dispute even when the team chose to release", () => {
    const action = escrowActionFor(heldState({ hasChargeback: true, teamDecision: "release" }));

    expect(action).toEqual({ kind: "paused", reason: "chargeback" });
  });

  test("follows the team's refund over an open return claim", () => {
    const action = escrowActionFor(heldState({ hasOpenReturnClaim: true, teamDecision: "refund" }));

    expect(action).toEqual({ kind: "refund", reason: "team" });
  });

  test("follows the team's release before the seventh day", () => {
    const action = escrowActionFor(
      heldState({ teamDecision: "release", now: new Date("2026-12-02T10:00:00Z") }),
    );

    expect(action).toEqual({ kind: "release" });
  });

  test("waits for the guarantee before the team's release", () => {
    const action = escrowActionFor(heldState({ teamDecision: "release", escrow: null }));

    expect(action).toEqual({ kind: "wait", reason: "escrow_not_started", until: null });
  });

  test("does nothing more once the gateway ended the guarantee", () => {
    const action = escrowActionFor(
      heldState({
        shipmentStatus: "cancelled",
        escrow: { status: "done", expiresAt: EXPIRES_AT },
      }),
    );

    expect(action).toEqual({ kind: "finished" });
  });
});

describe("escrowActionFor with a return closed with the supplier owing", () => {
  const OWED = { owedCents: 7500, refundRefused: false };

  test("gives the debt back from the held money before the seventh day", () => {
    const action = escrowActionFor(
      heldState({ returnCredit: OWED, hasOpenReturnClaim: true, now: DELIVERED_AT }),
    );

    expect(action).toEqual({ kind: "return_refund", owedCents: 7500 });
  });

  test("waits for the guarantee before giving the debt back", () => {
    const action = escrowActionFor(heldState({ returnCredit: OWED, escrow: null }));

    expect(action).toEqual({ kind: "wait", reason: "escrow_not_started", until: null });
  });

  test("pauses for the team once the gateway refused the refund", () => {
    const action = escrowActionFor(
      heldState({ returnCredit: { owedCents: 7500, refundRefused: true } }),
    );

    expect(action).toEqual({ kind: "paused", reason: "return_refund_refused" });
  });

  test("still refunds a returned parcel in full", () => {
    const action = escrowActionFor(heldState({ returnCredit: OWED, shipmentStatus: "returned" }));

    expect(action).toEqual({ kind: "refund", reason: "returned" });
  });

  test("follows the team's release over the debt", () => {
    const action = escrowActionFor(heldState({ returnCredit: OWED, teamDecision: "release" }));

    expect(action).toEqual({ kind: "release" });
  });

  test("does not flag the parcel near the deadline while giving the debt back", () => {
    const state = heldState({
      returnCredit: OWED,
      now: new Date(EXPIRES_AT.getTime() - 24 * 3600_000),
    });

    expect(escrowNeedsAttention(state)).toBe(false);
  });
});

describe("returnRefundShares", () => {
  test("gives the debt back with SellBridge's fee in proportion", () => {
    const shares = returnRefundShares({
      amountCents: 10_000,
      platformFeeCents: 400,
      owedCents: 7500,
    });

    expect(shares).toEqual({ refundCents: 7500, platformShareCents: 300, uncoveredCents: 0 });
  });

  test("gives back the whole payment and leaves the rest when the debt is larger", () => {
    const shares = returnRefundShares({
      amountCents: 10_000,
      platformFeeCents: 400,
      owedCents: 12_500,
    });

    expect(shares).toEqual({ refundCents: 10_000, platformShareCents: 400, uncoveredCents: 2500 });
  });

  test("rounds the fee share to the nearest cent", () => {
    const shares = returnRefundShares({
      amountCents: 10_000,
      platformFeeCents: 333,
      owedCents: 5000,
    });

    expect(shares.platformShareCents).toBe(167);
  });

  test("returns no fee share when the parcel had no fee", () => {
    const shares = returnRefundShares({
      amountCents: 10_000,
      platformFeeCents: 0,
      owedCents: 5000,
    });

    expect(shares.platformShareCents).toBe(0);
  });

  test.each([
    { amountCents: 0, platformFeeCents: 0, owedCents: 100 },
    { amountCents: Number.NaN, platformFeeCents: 0, owedCents: 100 },
    { amountCents: 10_000, platformFeeCents: 10_001, owedCents: 100 },
    { amountCents: 10_000, platformFeeCents: -1, owedCents: 100 },
    { amountCents: 10_000, platformFeeCents: 400, owedCents: 0 },
    { amountCents: 10_000, platformFeeCents: 400, owedCents: 12.5 },
  ])("throws RangeError on an amount out of range: %o", (input) => {
    expect(() => returnRefundShares(input)).toThrow(RangeError);
  });
});

describe("escrowNeedsAttention", () => {
  test("flags a parcel still undelivered five days before the deadline", () => {
    const state = heldState({
      shipmentStatus: "shipped",
      deliveredAt: null,
      now: new Date(EXPIRES_AT.getTime() - 5 * 24 * 3600_000),
    });

    expect(escrowNeedsAttention(state)).toBe(true);
  });

  test("does not flag it six days before the deadline", () => {
    const state = heldState({
      shipmentStatus: "shipped",
      deliveredAt: null,
      now: new Date(EXPIRES_AT.getTime() - 6 * 24 * 3600_000),
    });

    expect(escrowNeedsAttention(state)).toBe(false);
  });

  test("does not flag a parcel that is about to be released", () => {
    const state = heldState({ now: new Date(EXPIRES_AT.getTime() - 24 * 3600_000) });

    expect(escrowNeedsAttention(state)).toBe(false);
  });

  test("does not flag a guarantee the gateway already ended", () => {
    const state = heldState({
      escrow: { status: "done", expiresAt: EXPIRES_AT },
      now: EXPIRES_AT,
    });

    expect(escrowNeedsAttention(state)).toBe(false);
  });
});
