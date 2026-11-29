import { billingPlan } from "@sellbridge/shared/billing";
import { describe, expect, it } from "vitest";
import {
  daysUntil,
  freeSalesLeft,
  listingsLabel,
  meterValueLabel,
  nextPlanUp,
  pricePerListingLabel,
  storesLabel,
  upgradeNudge,
  usageMeters,
} from "./plan-pitch";

describe("usageMeters", () => {
  it("measures stores and listings against the plan limits", () => {
    const [stores, listings] = usageMeters(
      { stores: 2, listings: 150 },
      { stores: 3, listings: 300 },
    );
    expect(stores).toMatchObject({ used: 2, limit: 3 });
    expect(stores?.ratio).toBeCloseTo(2 / 3);
    expect(listings?.ratio).toBe(0.5);
  });

  it("caps the bar at full when the account is over the limit", () => {
    const [stores] = usageMeters({ stores: 4, listings: 0 }, { stores: 3, listings: 300 });
    expect(stores?.ratio).toBe(1);
  });

  it("has no bar without limits", () => {
    const meters = usageMeters({ stores: 1, listings: 10 }, null);
    expect(meters.map((meter) => meter.ratio)).toEqual([null, null]);
    expect(meters[1] === undefined ? "" : meterValueLabel(meters[1])).toBe("10");
  });

  it("labels the usage with its limit", () => {
    const [, listings] = usageMeters({ stores: 0, listings: 1200 }, { stores: 5, listings: 3000 });
    expect(listings === undefined ? "" : meterValueLabel(listings)).toBe("1.200 de 3.000");
  });
});

describe("upgradeNudge", () => {
  it("suggests the next plan once most of the listings are used", () => {
    const nudge = upgradeNudge(billingPlan("pro"), { stores: 1, listings: 900 });
    expect(nudge?.plan.id).toBe("business");
    expect(nudge?.reason).toBe("Você já usa 90% dos anúncios do Pro.");
  });

  it("points at the stores when they are the tighter limit", () => {
    const nudge = upgradeNudge(billingPlan("start"), { stores: 3, listings: 10 });
    expect(nudge?.reason).toBe("Você já usa 100% das lojas do Start.");
  });

  it("stays quiet while there is room", () => {
    expect(upgradeNudge(billingPlan("pro"), { stores: 2, listings: 500 })).toBeNull();
  });

  it("has nothing above the largest plan", () => {
    expect(upgradeNudge(billingPlan("elite"), { stores: 40, listings: 20_000 })).toBeNull();
    expect(nextPlanUp(billingPlan("elite"))).toBeNull();
  });
});

describe("pricePerListingLabel", () => {
  it("divides the monthly price by the listings", () => {
    expect(pricePerListingLabel(19_700, 1_000).replace(/\s/g, " ")).toBe("R$ 0,20");
  });

  it("refuses a plan without listings", () => {
    expect(() => pricePerListingLabel(100, 0)).toThrow(RangeError);
  });
});

describe("storesLabel and listingsLabel", () => {
  it("keeps a single store singular", () => {
    expect(storesLabel(1)).toBe("1 loja");
    expect(storesLabel(40)).toBe("40 lojas");
    expect(listingsLabel(20_000)).toBe("20.000 anúncios");
  });
});

describe("freeSalesLeft", () => {
  it("never goes below zero", () => {
    expect(freeSalesLeft(12, 20)).toBe(8);
    expect(freeSalesLeft(25, 20)).toBe(0);
  });
});

describe("daysUntil", () => {
  const now = new Date("2026-11-28T12:00:00Z");

  it("rounds a partial day up", () => {
    expect(daysUntil("2026-12-01T00:00:00Z", now)).toBe(3);
  });

  it("is zero once the date has passed", () => {
    expect(daysUntil("2026-11-01T00:00:00Z", now)).toBe(0);
  });

  it("refuses a value that is not a date", () => {
    expect(() => daysUntil("amanhã", now)).toThrow(RangeError);
  });
});
