import { describe, expect, it } from "vitest";
import {
  feeCheckTotalsOf,
  isPlatformFeeProblem,
  platformFeeVerdictOf,
  type FeeCheckGroup,
  type ReceivedFeeSplit,
} from "./platform-fee-check.ts";

const paid = { status: "approved", platformFeeCents: 400 } as const;

function split(overrides: Partial<ReceivedFeeSplit> = {}): ReceivedFeeSplit {
  return { status: "DONE", cancellationReason: null, totalValueCents: 400, ...overrides };
}

describe("platformFeeVerdictOf", () => {
  it("counts a credited share of the full fee as received", () => {
    expect(platformFeeVerdictOf(paid, split())).toBe("received");
  });

  it("counts a card share Asaas has not credited yet as on its way", () => {
    expect(platformFeeVerdictOf(paid, split({ status: "AWAITING_CREDIT" }))).toBe("awaiting");
    expect(platformFeeVerdictOf(paid, split({ status: "PENDING" }))).toBe("awaiting");
  });

  it("flags a paid parcel with no share in SellBridge's wallet as missing", () => {
    expect(platformFeeVerdictOf(paid, null)).toBe("missing");
  });

  it("flags a share smaller than the fee, credited or not", () => {
    expect(platformFeeVerdictOf(paid, split({ totalValueCents: 300 }))).toBe("lower");
    expect(
      platformFeeVerdictOf(paid, split({ status: "AWAITING_CREDIT", totalValueCents: 399 })),
    ).toBe("lower");
  });

  it("accepts a share above the fee as received", () => {
    expect(platformFeeVerdictOf(paid, split({ totalValueCents: 401 }))).toBe("received");
  });

  it("flags a charge the supplier confirmed as received in cash", () => {
    const cash = split({ status: "CANCELLED", cancellationReason: "PAYMENT_RECEIVED_IN_CASH" });

    expect(platformFeeVerdictOf(paid, cash)).toBe("cash");
  });

  it("flags cash even when the parcel was later given back", () => {
    const cash = split({ status: "CANCELLED", cancellationReason: "PAYMENT_RECEIVED_IN_CASH" });

    expect(platformFeeVerdictOf({ ...paid, status: "refunded" }, cash)).toBe("cash");
  });

  it("flags a share Asaas cancelled or refused on a parcel that is still paid", () => {
    const deleted = split({ status: "CANCELLED", cancellationReason: "PAYMENT_DELETED" });

    expect(platformFeeVerdictOf(paid, deleted)).toBe("cancelled");
    expect(platformFeeVerdictOf(paid, split({ status: "REFUSED" }))).toBe("cancelled");
  });

  it("flags a refund Asaas made that SellBridge still sees as paid", () => {
    const refunded = split({ status: "CANCELLED", cancellationReason: "PAYMENT_REFUNDED" });

    expect(platformFeeVerdictOf(paid, refunded)).toBe("refunded_unrecorded");
    expect(platformFeeVerdictOf(paid, split({ status: "REFUNDED" }))).toBe("refunded_unrecorded");
  });

  it("accepts a cancelled share when the parcel's money went back to the reseller", () => {
    const refunded = split({ status: "CANCELLED", cancellationReason: "PAYMENT_REFUNDED" });

    expect(platformFeeVerdictOf({ ...paid, status: "refunded" }, refunded)).toBe("returned");
    expect(platformFeeVerdictOf({ ...paid, status: "charged_back" }, null)).toBe("returned");
  });

  it("flags a share Asaas blocked for a value divergence", () => {
    const blocked = split({ status: "BLOCKED_BY_VALUE_DIVERGENCE" });

    expect(platformFeeVerdictOf(paid, blocked)).toBe("blocked");
  });

  it("flags a split status it does not know instead of calling it fine", () => {
    expect(platformFeeVerdictOf(paid, split({ status: "SOMETHING_NEW" }))).toBe("unknown");
  });

  it("expects nothing from a parcel charged without a fee", () => {
    expect(platformFeeVerdictOf({ ...paid, platformFeeCents: 0 }, null)).toBe("no_fee");
  });
});

describe("isPlatformFeeProblem", () => {
  it("sends only the cases the team must look at to Problemas", () => {
    expect(isPlatformFeeProblem("cash")).toBe(true);
    expect(isPlatformFeeProblem("missing")).toBe(true);
    expect(isPlatformFeeProblem("received")).toBe(false);
    expect(isPlatformFeeProblem("awaiting")).toBe(false);
    expect(isPlatformFeeProblem("returned")).toBe(false);
  });
});

function group(overrides: Partial<FeeCheckGroup> = {}): FeeCheckGroup {
  return {
    status: "approved",
    parcelCount: 1,
    credited: true,
    amountCents: 10_000,
    platformFeeCents: 400,
    verdict: "received",
    receivedFeeCents: 400,
    ...overrides,
  };
}

describe("feeCheckTotalsOf", () => {
  it("adds sold, expected, received and on-the-way shares of a month", () => {
    const totals = feeCheckTotalsOf([
      group(),
      group({
        verdict: "awaiting",
        amountCents: 5_000,
        platformFeeCents: 200,
        receivedFeeCents: 200,
      }),
    ]);

    expect(totals).toEqual({
      soldCents: 15_000,
      expectedFeeCents: 600,
      receivedFeeCents: 400,
      awaitingFeeCents: 200,
      missingFeeCents: 0,
      problemCount: 0,
      uncheckedCount: 0,
    });
  });

  it("counts a missing share and only the difference of a lower one", () => {
    const totals = feeCheckTotalsOf([
      group({ verdict: "missing", receivedFeeCents: 0 }),
      group({ verdict: "lower", receivedFeeCents: 300 }),
    ]);

    expect(totals.missingFeeCents).toBe(500);
    expect(totals.receivedFeeCents).toBe(300);
    expect(totals.problemCount).toBe(2);
  });

  it("counts a cash charge's whole fee as missing", () => {
    const totals = feeCheckTotalsOf([group({ verdict: "cash", receivedFeeCents: 400 })]);

    expect(totals.missingFeeCents).toBe(400);
    expect(totals.receivedFeeCents).toBe(0);
  });

  it("leaves parcels given back out of what was sold and expected", () => {
    const totals = feeCheckTotalsOf([
      group({ status: "refunded", verdict: "returned", receivedFeeCents: 400 }),
    ]);

    expect(totals.soldCents).toBe(0);
    expect(totals.expectedFeeCents).toBe(0);
    expect(totals.missingFeeCents).toBe(0);
  });

  it("counts parcels not checked yet apart, neither received nor missing", () => {
    const totals = feeCheckTotalsOf([group({ verdict: null, receivedFeeCents: 0 })]);

    expect(totals.uncheckedCount).toBe(1);
    expect(totals.expectedFeeCents).toBe(400);
    expect(totals.missingFeeCents).toBe(0);
  });
});

describe("feeCheckTotalsOf with summed groups", () => {
  it("adds a lower group's shortfall and counts each of its parcels as a problem", () => {
    const totals = feeCheckTotalsOf([
      group({ verdict: "lower", parcelCount: 3, platformFeeCents: 1_200, receivedFeeCents: 900 }),
    ]);

    expect(totals.missingFeeCents).toBe(300);
    expect(totals.problemCount).toBe(3);
  });
});

describe("feeCheckTotalsOf with shares not credited yet", () => {
  it("counts a lower share Asaas has not credited as on its way, not received", () => {
    const totals = feeCheckTotalsOf([
      group({ verdict: "lower", credited: false, receivedFeeCents: 300 }),
    ]);

    expect(totals.receivedFeeCents).toBe(0);
    expect(totals.awaitingFeeCents).toBe(300);
    expect(totals.missingFeeCents).toBe(100);
  });
});
