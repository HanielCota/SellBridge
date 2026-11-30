import type { SalesSummary } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { statementTotalParts } from "./statement-totals";

function summary(overrides: Partial<SalesSummary> = {}): SalesSummary {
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

describe("statement total parts", () => {
  it("shows what the paid sales brought in", () => {
    const parts = statementTotalParts(summary({ orders: 2, revenueCents: 9_000 }));
    expect(parts[0]).toMatch(/^de R\$\s90,00 em 2 vendas$/);
  });

  it("says there are no paid sales when there are none", () => {
    expect(statementTotalParts(summary())).toEqual(["Nenhuma venda paga"]);
  });

  it("shows the money given back on cancellations", () => {
    const parts = statementTotalParts(summary({ cancelledOrders: 1, refundCents: 3_290 }));
    expect(parts[1]).toMatch(/^1 cancelado \(R\$\s32,90 devolvidos ao comprador\)$/);
  });

  it("shows what unpaid orders add up to only when there are some", () => {
    const waiting = summary({ unpaidOrders: 3, unpaidTotalCents: 12_000 });
    expect(statementTotalParts(waiting)[1]).toMatch(
      /^3 pedidos aguardando pagamento \(R\$\s120,00 que ainda não contam\)$/,
    );
    expect(statementTotalParts(summary())).toHaveLength(1);
  });
});
