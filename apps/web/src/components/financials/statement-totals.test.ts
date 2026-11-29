import type { SalesSummary } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { statementFigures } from "./statement-totals";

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

function detailOf(label: string, data: SalesSummary): string | undefined {
  return statementFigures(data).find((figure) => figure.label === label)?.detail;
}

describe("statement figures", () => {
  it("shows the average sale when there are paid sales", () => {
    const detail = detailOf("Vendas", summary({ orders: 2, averageTicketCents: 4_500 }));
    expect(detail).toMatch(/^Média de R\$\s45,00 por venda$/);
  });

  it("says there are no paid sales when the average is missing", () => {
    expect(detailOf("Vendas", summary())).toBe("Nenhuma venda paga");
  });

  it("shows the money given back on cancellations", () => {
    const detail = detailOf("Cancelados", summary({ cancelledOrders: 1, refundCents: 3_290 }));
    expect(detail).toMatch(/^R\$\s32,90 devolvidos ao comprador$/);
  });

  it("shows what unpaid orders add up to only when there are some", () => {
    const waiting = summary({ unpaidOrders: 3, unpaidTotalCents: 12_000 });
    expect(detailOf("Aguardando pagamento", waiting)).toMatch(/^R\$\s120,00 que ainda não contam$/);
    expect(detailOf("Aguardando pagamento", summary())).toBe("Nenhum pedido esperando");
  });
});
