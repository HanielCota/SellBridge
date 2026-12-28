import { paidBillingPlan } from "@sellbridge/shared/billing";
import { describe, expect, test } from "vitest";
import {
  nextMonthlyDueDate,
  previousMonthlyDueDate,
  refundableFirstFee,
  startOfDueDate,
  subscriptionBillingState,
} from "./subscription-state.ts";
import type { AsaasSubscription, AsaasSubscriptionCharge } from "./subscriptions.ts";

const GRACE_DAYS = 7;
/** Before every charge still waiting in these cases falls due. */
const NOW = new Date("2026-11-19T12:00:00-03:00");

function subscription(overrides: Partial<AsaasSubscription> = {}): AsaasSubscription {
  return {
    id: "sub_1",
    customer: "cus_1",
    status: "ACTIVE",
    deleted: false,
    value: 197,
    nextDueDate: "2026-12-19",
    billingType: "PIX",
    ...overrides,
  };
}

function charge(dueDate: string, status: string, id = `pay_${dueDate}`): AsaasSubscriptionCharge {
  return {
    id,
    subscription: "sub_1",
    status,
    value: 197,
    dueDate,
    invoiceUrl: "https://asaas.test/i/1",
  };
}

describe("due dates", () => {
  test("starts a due date at midnight in Brasília", () => {
    expect(startOfDueDate("2026-11-19").toISOString()).toBe("2026-11-19T03:00:00.000Z");
  });

  test("moves a due date to the same day next month", () => {
    expect(nextMonthlyDueDate("2026-11-19")).toBe("2026-12-19");
  });

  test("moves December to January of the next year", () => {
    expect(nextMonthlyDueDate("2026-12-05")).toBe("2027-01-05");
  });

  test("falls back to the last day of a shorter month", () => {
    expect(nextMonthlyDueDate("2027-01-31")).toBe("2027-02-28");
  });

  test("moves a due date to the same day last month", () => {
    expect(previousMonthlyDueDate("2027-01-05")).toBe("2026-12-05");
    expect(previousMonthlyDueDate("2027-03-31")).toBe("2027-02-28");
  });

  test("throws RangeError for a date Asaas would never send", () => {
    expect(() => startOfDueDate("19/11/2026")).toThrow(RangeError);
  });
});

describe("subscription billing state", () => {
  test("waits for the first payment before granting anything", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-11-19", "PENDING")],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state).toMatchObject({ status: "incomplete", periodEnd: null, paidPeriod: null });
    expect(state.openCharge?.id).toBe("pay_2026-11-19");
  });

  test("keeps the plan until the day after the next due date once paid", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-12-19", "PENDING"), charge("2026-11-19", "RECEIVED")],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state.status).toBe("active");
    expect(state.periodEnd?.toISOString()).toBe("2026-12-20T03:00:00.000Z");
    expect(state.paidPeriod?.start.toISOString()).toBe("2026-11-19T03:00:00.000Z");
    expect(state.paidPeriod?.end.toISOString()).toBe("2026-12-19T03:00:00.000Z");
    expect(state.openCharge?.id).toBe("pay_2026-12-19");
  });

  test("counts a card payment still settling as paid", () => {
    const state = subscriptionBillingState({
      subscription: subscription({ billingType: "CREDIT_CARD" }),
      charges: [charge("2026-11-19", "CONFIRMED")],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state.status).toBe("active");
  });

  test("gives a late charge the grace from its due date", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-12-19", "OVERDUE"), charge("2026-11-19", "RECEIVED")],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state.status).toBe("past_due");
    expect(state.periodEnd?.toISOString()).toBe("2026-12-26T03:00:00.000Z");
    expect(state.openCharge?.status).toBe("OVERDUE");
  });

  test("never cuts the paid month short when the grace is zero", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-12-19", "OVERDUE"), charge("2026-11-19", "RECEIVED")],
      graceDays: 0,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state.periodEnd?.toISOString()).toBe("2026-12-20T03:00:00.000Z");
  });

  test("keeps the plan through the contract's 5 days of grace and drops it on the next day", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-12-19", "OVERDUE"), charge("2026-11-19", "RECEIVED")],
      graceDays: 5,
      prepaidUntil: null,
      now: NOW,
    });
    const subscriptionState = { status: state.status, plan: "pro", periodEnd: state.periodEnd };

    const lastMinute = paidBillingPlan(subscriptionState, new Date("2026-12-23T23:59:00-03:00"));
    const nextDay = paidBillingPlan(subscriptionState, new Date("2026-12-24T00:00:00-03:00"));

    expect(state.periodEnd?.toISOString()).toBe("2026-12-24T03:00:00.000Z");
    expect(lastMinute?.id).toBe("pro");
    expect(nextDay).toBeNull();
  });

  test("keeps the earlier 7 days of grace for a charge due before December 2026", () => {
    const state = subscriptionBillingState({
      subscription: subscription({ nextDueDate: "2026-11-25" }),
      charges: [charge("2026-11-25", "OVERDUE"), charge("2026-10-25", "RECEIVED")],
      graceDays: 5,
      prepaidUntil: null,
      now: NOW,
    });
    const subscriptionState = { status: state.status, plan: "pro", periodEnd: state.periodEnd };

    const sixthDay = paidBillingPlan(subscriptionState, new Date("2026-11-30T12:00:00-03:00"));

    expect(state.periodEnd?.toISOString()).toBe("2026-12-02T03:00:00.000Z");
    expect(sixthDay?.id).toBe("pro");
  });

  test("lets the paid month run out after the subscription is ended", () => {
    const state = subscriptionBillingState({
      subscription: subscription({ status: "INACTIVE", deleted: true }),
      charges: [charge("2026-11-19", "RECEIVED")],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state).toMatchObject({ status: "active", cancelAtPeriodEnd: true });
    expect(state.periodEnd?.toISOString()).toBe("2026-12-20T03:00:00.000Z");
  });

  test("marks an ended subscription that was never paid as canceled", () => {
    const state = subscriptionBillingState({
      subscription: subscription({ status: "INACTIVE", deleted: true }),
      charges: [],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state).toMatchObject({ status: "canceled", periodEnd: null, cancelAtPeriodEnd: true });
  });

  test("does not count a refunded charge as paid", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-11-19", "REFUNDED")],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state.status).toBe("incomplete");
  });

  // Regression: a refund waiting for authorization left the charge "received" and kept the plan.
  test("does not count a received charge with a refund under way as paid", () => {
    const state = subscriptionBillingState({
      subscription: subscription({ status: "INACTIVE", deleted: true }),
      charges: [
        {
          ...charge("2026-11-19", "RECEIVED"),
          refunds: [{ status: "AWAITING_CRITICAL_ACTION_AUTHORIZATION" }],
        },
      ],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state).toMatchObject({ status: "canceled", periodEnd: null });
  });

  test("counts a charge as paid again once its refund is cancelled", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [{ ...charge("2026-11-19", "RECEIVED"), refunds: [{ status: "CANCELLED" }] }],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state.status).toBe("active");
  });

  test("treats a renewal past its due day as late before Asaas marks it overdue", () => {
    const unpaidRenewal = {
      subscription: subscription(),
      charges: [charge("2026-12-19", "PENDING"), charge("2026-11-19", "RECEIVED")],
      graceDays: 5,
      prepaidUntil: null,
    };

    const dueDay = subscriptionBillingState({
      ...unpaidRenewal,
      now: new Date("2026-12-19T23:59:00-03:00"),
    });
    const dayAfter = subscriptionBillingState({
      ...unpaidRenewal,
      now: new Date("2026-12-20T00:00:00-03:00"),
    });

    expect(dueDay.status).toBe("active");
    expect(dayAfter.status).toBe("past_due");
    expect(dayAfter.periodEnd?.toISOString()).toBe("2026-12-24T03:00:00.000Z");
  });

  test("ends the grace on the same day whether or not Asaas ever marks the charge overdue", () => {
    const ends = ["PENDING", "OVERDUE"].map((status) => {
      const state = subscriptionBillingState({
        subscription: subscription(),
        charges: [charge("2026-12-19", status), charge("2026-11-19", "RECEIVED")],
        graceDays: 5,
        prepaidUntil: null,
        now: new Date("2027-03-01T12:00:00-03:00"),
      });
      return state.periodEnd?.toISOString();
    });

    expect(ends).toEqual(["2026-12-24T03:00:00.000Z", "2026-12-24T03:00:00.000Z"]);
  });

  test("counts a fee paid late from its due date, so paying late adds no day", () => {
    const paidLate = { ...charge("2026-12-19", "RECEIVED"), paymentDate: "2026-12-23" };

    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2027-01-19", "PENDING"), paidLate, charge("2026-11-19", "RECEIVED")],
      graceDays: 5,
      prepaidUntil: null,
      now: new Date("2026-12-23T12:00:00-03:00"),
    });

    expect(state.periodEnd?.toISOString()).toBe("2027-01-20T03:00:00.000Z");
  });

  // Due dates as the Asaas sandbox generated them on 26/12/2026 for a subscription due on day 31.
  test.each([
    ["2027-02-28", ["2027-01-31"], "2027-03-31"],
    ["2027-04-30", ["2027-03-31"], "2027-05-31"],
    ["2027-02-28", ["2027-01-30"], "2027-03-30"],
    ["2027-02-28", ["2027-01-29"], "2027-03-29"],
    ["2027-02-28", ["2027-01-28"], "2027-03-28"],
  ])(
    "pays the month from %s until the day the subscription returns to (after %j)",
    (paid, earlier, next) => {
      const state = subscriptionBillingState({
        subscription: subscription(),
        charges: [
          charge(next, "PENDING"),
          charge(paid, "RECEIVED"),
          ...earlier.map((dueDate) => charge(dueDate, "RECEIVED")),
        ],
        graceDays: 5,
        prepaidUntil: null,
        now: new Date(`${paid}T12:00:00-03:00`),
      });

      expect(state.paidPeriod?.end).toEqual(startOfDueDate(next));
      expect(state.periodEnd?.getTime()).toBe(startOfDueDate(next).getTime() + 86_400_000);
    },
  );

  test("ignores a charge moved to a later day by hand when the paid one was on its own day", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-12-28", "PENDING"), charge("2026-11-10", "RECEIVED")],
      graceDays: 5,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state.periodEnd?.toISOString()).toBe("2026-12-11T03:00:00.000Z");
  });

  test("ignores a late charge older than the last payment", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-11-19", "RECEIVED"), charge("2026-10-19", "OVERDUE")],
      graceDays: GRACE_DAYS,
      prepaidUntil: null,
      now: NOW,
    });

    expect(state.status).toBe("active");
    expect(state.openCharge).toBeNull();
  });

  test("keeps a month an earlier subscription paid until the new one charges", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-12-19", "PENDING")],
      graceDays: GRACE_DAYS,
      prepaidUntil: new Date("2026-12-20T03:00:00Z"),
      now: NOW,
    });

    expect(state.status).toBe("active");
    expect(state.periodEnd?.toISOString()).toBe("2026-12-20T03:00:00.000Z");
    expect(state.paidPeriod?.start.toISOString()).toBe("2026-11-19T03:00:00.000Z");
    expect(state.paidPeriod?.end.toISOString()).toBe("2026-12-19T03:00:00.000Z");
  });

  test("gives the first charge after a prepaid month the usual grace", () => {
    const state = subscriptionBillingState({
      subscription: subscription(),
      charges: [charge("2026-12-19", "OVERDUE")],
      graceDays: GRACE_DAYS,
      prepaidUntil: new Date("2026-12-20T03:00:00Z"),
      now: NOW,
    });

    expect(state.status).toBe("past_due");
    expect(state.periodEnd?.toISOString()).toBe("2026-12-26T03:00:00.000Z");
  });
});

describe("first monthly fee refund", () => {
  const first = { ...charge("2026-11-19", "RECEIVED", "pay_first"), paymentDate: "2026-11-19" };

  test("gives the first fee back on the seventh day after it was paid", () => {
    const refundable = refundableFirstFee({
      charges: [first],
      firstPaidOn: "2026-11-19",
      today: "2026-11-26",
    });

    expect(refundable?.id).toBe("pay_first");
  });

  test("keeps the first fee from the eighth day on", () => {
    const refundable = refundableFirstFee({
      charges: [first],
      firstPaidOn: "2026-11-19",
      today: "2026-11-27",
    });

    expect(refundable).toBeNull();
  });

  test("never gives back a fee after the first", () => {
    const second = { ...charge("2026-12-19", "RECEIVED", "pay_second"), paymentDate: "2026-12-19" };

    const refundable = refundableFirstFee({
      charges: [second, first],
      firstPaidOn: "2026-11-19",
      today: "2026-12-20",
    });

    expect(refundable).toBeNull();
  });

  test("never counts a new subscription's fee as the account's first", () => {
    const again = { ...charge("2027-03-02", "RECEIVED", "pay_again"), paymentDate: "2027-03-02" };

    const refundable = refundableFirstFee({
      charges: [again],
      firstPaidOn: "2026-11-19",
      today: "2027-03-03",
    });

    expect(refundable).toBeNull();
  });
});
