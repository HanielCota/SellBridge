import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PeriodSummary } from "./period-summary";

const EMPTY = {
  revenueCents: 0,
  orders: 0,
  profitCents: 0,
  pendingCostOrders: 0,
  pendingCostRevenueCents: 0,
};

function textOf(markup: string): string {
  return markup.replaceAll(/<[^>]+>/g, "");
}

describe("PeriodSummary", () => {
  it("says the previous period had no sales without calling them the first ever", () => {
    const text = textOf(
      renderToStaticMarkup(
        <PeriodSummary
          current={{ ...EMPTY, revenueCents: 16_000, orders: 3, profitCents: 4_000 }}
          previous={EMPTY}
          points={[]}
          bucket="day"
          fromDate="2026-10-20"
        />,
      ),
    );

    expect(text).toContain("O período anterior não teve vendas para comparar.");
    expect(text).not.toContain("primeiras vendas");
  });
});
