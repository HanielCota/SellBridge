import { describe, expect, it } from "vitest";
import {
  averageTicketCents,
  brazilHour,
  firstNameOf,
  isBeforeFirstSale,
  formatMarginChange,
  greetingFor,
  marginChangePoints,
  overviewGreeting,
  overviewStory,
  periodOpening,
  splitMoney,
} from "./overview-copy";

const THIRTY_DAYS = {
  preset: "30d",
  fromDate: "2026-10-30",
  toDate: "2026-11-28",
  days: 30,
} as const;

describe("greetingFor", () => {
  it("greets by the time of day", () => {
    expect(greetingFor(8)).toBe("Bom dia");
    expect(greetingFor(12)).toBe("Boa tarde");
    expect(greetingFor(17)).toBe("Boa tarde");
    expect(greetingFor(18)).toBe("Boa noite");
    expect(greetingFor(2)).toBe("Boa noite");
  });
});

describe("brazilHour", () => {
  it("reads the hour in Brazil, not in the server's zone", () => {
    expect(brazilHour(new Date("2026-11-28T15:30:00Z"))).toBe(12);
  });
});

describe("overviewGreeting", () => {
  it("uses only the first name", () => {
    expect(overviewGreeting("  Ana Paula Souza ", 9)).toBe("Bom dia, Ana");
  });

  it("drops the name when it is blank", () => {
    expect(firstNameOf("   ")).toBeNull();
    expect(overviewGreeting("", 20)).toBe("Boa noite");
  });
});

describe("periodOpening", () => {
  it("names the period in words", () => {
    expect(periodOpening({ ...THIRTY_DAYS, preset: "today", days: 1 })).toBe("Hoje");
    expect(periodOpening(THIRTY_DAYS)).toBe("Nos últimos 30 dias");
  });
});

describe("overviewStory", () => {
  it("tells the amount, the orders and the change against the previous period", () => {
    const story = overviewStory(
      THIRTY_DAYS,
      { revenueCents: 1_248_090, orders: 146 },
      { revenueCents: 1_057_000, orders: 152 },
    );
    expect(story.before).toBe("Nos últimos 30 dias você vendeu ");
    expect(story.amount).toBe("R$ 12.480,90");
    expect(story.after).toBe(" em 146 pedidos, 18% a mais que no período anterior.");
  });

  it("says a fall plainly", () => {
    const story = overviewStory(
      { ...THIRTY_DAYS, preset: "today", days: 1 },
      { revenueCents: 5_000, orders: 1 },
      { revenueCents: 10_000, orders: 2 },
    );
    expect(`${story.before}${story.amount}${story.after}`).toBe(
      "Hoje você vendeu R$ 50,00 em 1 pedido, 50% a menos que no dia anterior.",
    );
  });

  it("leaves the comparison out when the previous period sold nothing", () => {
    const story = overviewStory(
      THIRTY_DAYS,
      { revenueCents: 9_900, orders: 2 },
      { revenueCents: 0, orders: 0 },
    );
    expect(story.after).toBe(" em 2 pedidos.");
  });

  it("says there is no sale instead of showing zeros", () => {
    const story = overviewStory(
      THIRTY_DAYS,
      { revenueCents: 0, orders: 0 },
      { revenueCents: 0, orders: 0 },
    );
    expect(story).toEqual({
      before: "Nos últimos 30 dias, nenhuma venda por enquanto.",
      amount: null,
      after: "",
    });
  });
});

describe("splitMoney", () => {
  it("sets the cents apart", () => {
    expect(splitMoney(1_248_090)).toEqual({ whole: "R$ 12.480", fraction: ",90" });
  });
});

describe("averageTicketCents", () => {
  it("is null without orders", () => {
    expect(averageTicketCents({ revenueCents: 0, orders: 0 })).toBeNull();
    expect(averageTicketCents({ revenueCents: 1_000, orders: 3 })).toBe(333);
  });
});

describe("marginChangePoints", () => {
  it("compares margins in percentage points", () => {
    const points = marginChangePoints(
      { revenueCents: 10_000, profitCents: 2_500, pendingCostRevenueCents: 0 },
      { revenueCents: 10_000, profitCents: 2_380, pendingCostRevenueCents: 0 },
    );
    expect(points).toBe(1.2);
    expect(formatMarginChange(1.2)).toBe("+1,2 p.p.");
    expect(formatMarginChange(-0.5)).toBe("−0,5 p.p.");
    expect(formatMarginChange(0)).toBe("igual");
  });
});

describe("isBeforeFirstSale", () => {
  const quiet = {
    setupPending: true,
    orders: 0,
    cancelledOrders: 0,
    previousOrders: 0,
    onDefaultPeriod: true,
  };

  it("keeps the normal page when a quiet period is picked, so the period buttons stay", () => {
    expect(isBeforeFirstSale({ ...quiet, onDefaultPeriod: false })).toBe(false);
  });

  it("keeps the normal page when the period before had sales", () => {
    expect(isBeforeFirstSale({ ...quiet, previousOrders: 3 })).toBe(false);
  });

  it("shows the way to the first sale on the default view of a new account", () => {
    expect(isBeforeFirstSale(quiet)).toBe(true);
  });
});
