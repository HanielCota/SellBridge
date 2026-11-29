import { BILLING_PLANS } from "@sellbridge/shared/billing";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/billing/billing.queries", () => ({ billingQueryOptions: () => ({}) }));

import type { BillingData } from "./billing-data";
import { heroState } from "./hero-state";

type Subscription = NonNullable<BillingData["subscription"]>;

function account(overrides: Partial<BillingData> = {}): BillingData {
  return {
    access: { kind: "none", limits: { stores: 0, listings: 0 } },
    courtesy: null,
    subscription: null,
    enabled: true,
    canManage: true,
    notice: null,
    usage: { stores: 2, listings: 40 },
    plans: BILLING_PLANS,
    prices: [],
    ...overrides,
  };
}

function activeSubscription(overrides: Partial<Subscription> = {}): Subscription {
  return {
    status: "active",
    plan: "pro",
    periodEnd: "2026-12-20T03:00:00.000Z",
    cancelAtPeriodEnd: false,
    paymentMethod: "credit_card",
    scheduledPlan: null,
    scheduledPlanAt: null,
    upgradePlan: null,
    hasSubscription: true,
    ...overrides,
  };
}

const proAccess = {
  kind: "plan" as const,
  planId: "pro" as const,
  source: "subscription" as const,
  limits: { stores: 5, listings: 1_000 },
};

describe("heroState", () => {
  it("stays calm while billing has not started", () => {
    expect(heroState(account({ enabled: false })).kind).toBe("off");
  });

  it("offers the smallest plan that fits an account without a plan", () => {
    const state = heroState(account());
    expect(state).toMatchObject({ kind: "choose", offer: { id: "start" } });
  });

  it("counts the free sales left", () => {
    const state = heroState(
      account({ access: { kind: "free", salesUsed: 14, limits: { stores: 1, listings: 100 } } }),
    );
    expect(state).toMatchObject({ kind: "free", salesUsed: 14, salesLeft: 6 });
  });

  it("counts the days left in the launch transition", () => {
    const state = heroState(
      account({ access: { kind: "transition", until: "2026-12-05T03:00:00.000Z", limits: null } }),
      new Date("2026-11-28T12:00:00Z"),
    );
    expect(state).toMatchObject({ kind: "transition", daysLeft: 7 });
  });

  it("asks for the payment before anything else", () => {
    const state = heroState(
      account({
        access: proAccess,
        subscription: activeSubscription({ status: "past_due" }),
        notice: { kind: "payment_failed" },
      }),
    );
    expect(state.kind).toBe("pay");
  });

  it("suggests the next plan when the current one is almost full", () => {
    const state = heroState(
      account({
        access: proAccess,
        subscription: activeSubscription(),
        usage: { stores: 2, listings: 950 },
      }),
    );
    expect(state).toMatchObject({
      kind: "plan",
      plan: { id: "pro" },
      nudge: { plan: { id: "business" } },
    });
  });

  it("keeps a courtesy account away from checkout", () => {
    const state = heroState(
      account({
        access: { ...proAccess, source: "courtesy" },
        courtesy: { planId: "pro", expiresAt: null },
      }),
    );
    expect(state.kind).toBe("courtesy");
  });
});
