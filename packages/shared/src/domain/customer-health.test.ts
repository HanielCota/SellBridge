import { describe, expect, it } from "vitest";
import {
  assessCustomerHealth,
  healthLevel,
  needsHelp,
  type CustomerSignals,
} from "./customer-health.ts";

const NOW = new Date("2026-10-11T12:00:00Z");

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000);
}

/** A reseller who finished the first steps, sells steadily and signed in today. */
function signals(overrides: Partial<CustomerSignals> = {}): CustomerSignals {
  return {
    banned: false,
    createdAt: daysAgo(60),
    hasHolder: true,
    hasSupplier: true,
    stores: [{ marketplace: "shopee", shopName: "Loja", status: "connected", supplierName: null }],
    publishedListings: 10,
    failedListings: 0,
    waitingTickets: 0,
    oldestWaitingSince: null,
    nextResponseDueAt: null,
    recentOrders: 20,
    previousOrders: 18,
    lastSeenAt: daysAgo(0),
    courtesyExpiresAt: null,
    ...overrides,
  };
}

function inDays(days: number): Date {
  return new Date(NOW.getTime() + days * 86_400_000);
}

describe("courtesy plan ending", () => {
  it("tells the team from seven days before the end, without lowering the score", () => {
    const health = assessCustomerHealth(signals({ courtesyExpiresAt: inDays(7) }), NOW);

    expect(health.issues).toEqual([{ kind: "courtesy", expiresAt: inDays(7), daysLeft: 7 }]);
    expect(health.score).toBe(100);
  });

  it("stays quiet while the end is further away or there is no end", () => {
    expect(assessCustomerHealth(signals({ courtesyExpiresAt: inDays(8) }), NOW).issues).toEqual([]);
    expect(assessCustomerHealth(signals({ courtesyExpiresAt: null }), NOW).issues).toEqual([]);
  });

  it("says the last day is today, not tomorrow, on the plan's last day", () => {
    // NOW is 09:00 in Brasília on 11/10; the plan covers that whole day and ends at its midnight.
    const endOfToday = new Date("2026-10-12T03:00:00Z");

    const health = assessCustomerHealth(signals({ courtesyExpiresAt: endOfToday }), NOW);

    expect(health.issues).toEqual([{ kind: "courtesy", expiresAt: endOfToday, daysLeft: 0 }]);
  });

  it("counts tomorrow as one day left", () => {
    const endOfTomorrow = new Date("2026-10-13T03:00:00Z");

    const health = assessCustomerHealth(signals({ courtesyExpiresAt: endOfTomorrow }), NOW);

    expect(health.issues).toMatchObject([{ kind: "courtesy", daysLeft: 1 }]);
  });

  it("stops once the plan is over", () => {
    const health = assessCustomerHealth(signals({ courtesyExpiresAt: NOW }), NOW);

    expect(health.issues).toEqual([]);
  });
});

describe("assessCustomerHealth", () => {
  it("gives a healthy seller full marks and no issues", () => {
    const health = assessCustomerHealth(signals(), NOW);
    expect(health).toMatchObject({
      score: 100,
      level: "healthy",
      issues: [],
      completedSteps: 4,
      nextStep: null,
      stage: "selling",
    });
  });

  it("flags expired or failing stores but not connected ones", () => {
    const stores = [
      { marketplace: "shopee", shopName: "Shopee", status: "expired", supplierName: null },
      { marketplace: "mercado_livre", shopName: "ML", status: "error", supplierName: null },
      { marketplace: "tiktok_shop", shopName: "TikTok", status: "connected", supplierName: null },
    ];
    const health = assessCustomerHealth(signals({ stores }), NOW);
    expect(health.issues).toEqual([{ kind: "store", stores: stores.slice(0, 2) }]);
    expect(health.score).toBe(75);
    expect(health.stage).toBe("at_risk");
  });

  it("orders issues from the most to the least urgent", () => {
    const health = assessCustomerHealth(
      signals({
        stores: [
          { marketplace: "shopee", shopName: "Shopee", status: "expired", supplierName: null },
        ],
        failedListings: 3,
        waitingTickets: 1,
        recentOrders: 1,
        previousOrders: 10,
      }),
      NOW,
    );
    expect(health.issues.map((issue) => issue.kind)).toEqual([
      "store",
      "listings",
      "ticket",
      "cooling",
    ]);
    expect(health.score).toBe(30);
    expect(health.level).toBe("critical");
  });

  it("waits out the grace period before calling onboarding stalled", () => {
    const fresh = signals({ createdAt: daysAgo(1), stores: [], publishedListings: 0 });
    const freshHealth = assessCustomerHealth(fresh, NOW);
    expect(freshHealth.issues).toEqual([]);
    expect(freshHealth.stage).toBe("setup");
    expect(freshHealth.nextStep).toBe("store");
    expect(freshHealth.score).toBe(76);

    const stalled = assessCustomerHealth({ ...fresh, createdAt: daysAgo(12) }, NOW);
    expect(stalled.issues).toEqual([
      { kind: "onboarding", nextStep: "store", completedSteps: 2, idleDays: 12 },
    ]);
  });

  it("spots a sales drop only against a busy enough period", () => {
    const quiet = assessCustomerHealth(signals({ previousOrders: 4, recentOrders: 0 }), NOW);
    expect(quiet.issues).toEqual([]);

    const dropped = assessCustomerHealth(signals({ previousOrders: 10, recentOrders: 4 }), NOW);
    expect(dropped.issues).toEqual([{ kind: "cooling", reason: "decline", dropPercent: 60 }]);
    expect(dropped.stage).toBe("cooling");
  });

  it("calls a reseller inactive after a month without signing in", () => {
    const health = assessCustomerHealth(signals({ lastSeenAt: daysAgo(41) }), NOW);
    expect(health.issues).toEqual([{ kind: "cooling", reason: "inactive", idleDays: 41 }]);
    expect(assessCustomerHealth(signals({ lastSeenAt: null }), NOW).issues).toEqual([]);
  });

  it("leaves blocked accounts out of the score", () => {
    const health = assessCustomerHealth(signals({ banned: true, failedListings: 4 }), NOW);
    expect(health).toMatchObject({ score: null, level: null, issues: [], stage: null });
  });
});

describe("healthLevel", () => {
  it("splits the score into three bands", () => {
    expect(healthLevel(70)).toBe("healthy");
    expect(healthLevel(69)).toBe("attention");
    expect(healthLevel(40)).toBe("attention");
    expect(healthLevel(39)).toBe("critical");
  });
});

describe("waiting tickets", () => {
  it("says since when the oldest waits and when the first answer is due", () => {
    const health = assessCustomerHealth(
      signals({ waitingTickets: 2, oldestWaitingSince: daysAgo(1), nextResponseDueAt: NOW }),
      NOW,
    );

    expect(health.issues).toContainEqual({
      kind: "ticket",
      count: 2,
      waitingSince: daysAgo(1),
      dueAt: NOW,
    });
  });
});

describe("needsHelp", () => {
  it("does not count first steps, falling sales or a courtesy ending", () => {
    const health = {
      score: 30,
      level: "critical" as const,
      issues: [
        {
          kind: "onboarding" as const,
          nextStep: "holder" as const,
          completedSteps: 0,
          idleDays: 9,
        },
        { kind: "cooling" as const, reason: "inactive" as const, idleDays: 40 },
      ],
      completedSteps: 0,
      nextStep: "holder" as const,
      stage: "setup" as const,
    };

    expect(needsHelp(health)).toBe(false);
    expect(
      needsHelp({
        ...health,
        issues: [...health.issues, { kind: "ticket", count: 1, waitingSince: null, dueAt: null }],
      }),
    ).toBe(true);
  });
});
