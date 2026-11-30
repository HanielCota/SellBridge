import type { SalesSummary } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { moneyBreakdown, summaryHeadlines } from "./money-breakdown";

function summaryOf(overrides: Partial<SalesSummary>): SalesSummary {
  return {
    orders: 0,
    cancelledOrders: 0,
    revenueCents: 0,
    costCents: 0,
    feeCents: 0,
    refundCents: 0,
    returnCents: 0,
    commissionCents: 0,
    profitCents: 0,
    pendingCostOrders: 0,
    pendingCostRevenueCents: 0,
    unpaidOrders: 0,
    unpaidTotalCents: 0,
    averageTicketCents: null,
    reversedEarlierOrders: 0,
    reversedEarlierRevenueCents: 0,
    ...overrides,
  };
}

describe("moneyBreakdown", () => {
  it("splits the revenue into its parts with each share of it", () => {
    const current = summaryOf({
      revenueCents: 10_000,
      costCents: 5_000,
      feeCents: 1_500,
      profitCents: 3_500,
    });

    const parts = moneyBreakdown(current, summaryOf({}));

    expect(parts.map((part) => [part.key, part.cents, part.shareOfRevenue])).toEqual([
      ["cost", 5_000, 0.5],
      ["fee", 1_500, 0.15],
      ["profit", 3_500, 0.35],
    ]);
  });

  it("keeps an optional part that moved only in the previous period", () => {
    const parts = moneyBreakdown(
      summaryOf({ revenueCents: 1_000 }),
      summaryOf({ refundCents: 300 }),
    );

    expect(parts.find((part) => part.key === "refund")).toEqual({
      key: "refund",
      cents: 0,
      previousCents: 300,
      shareOfRevenue: 0,
    });
  });

  it("leaves shares empty when nothing was sold", () => {
    const parts = moneyBreakdown(summaryOf({ costCents: 200 }), summaryOf({}));

    expect(parts.every((part) => part.shareOfRevenue === null)).toBe(true);
  });
});

describe("summaryHeadlines", () => {
  it("lists revenue, profit, margin and sales with the previous period", () => {
    const current = summaryOf({ revenueCents: 2_000, profitCents: 500, orders: 4 });
    const previous = summaryOf({ revenueCents: 1_000, profitCents: 300, orders: 3 });

    const rows = summaryHeadlines(current, previous);

    expect(rows.map((row) => [row.label, row.count, row.previous])).toEqual([
      ["Receita", 2_000, 1_000],
      ["Lucro", 500, 300],
      ["Margem de lucro", 0.25, 0.3],
      ["Vendas", 4, 3],
    ]);
  });

  it("leaves sales of unknown cost out of the margin, as the sales report does", () => {
    const current = summaryOf({
      revenueCents: 2_000,
      pendingCostRevenueCents: 1_000,
      profitCents: 500,
    });

    const margin = summaryHeadlines(current, summaryOf({})).find(
      (row) => row.label === "Margem de lucro",
    );

    expect(margin?.count).toBe(0.5);
    expect(margin?.previous).toBeNull();
  });
});
