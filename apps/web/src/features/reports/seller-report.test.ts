import type { SalesSummary } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import type { ReportChart, ReportMetricRow } from "@/features/report-kit/report-model";
import { parseStoredReport } from "@/features/report-kit/report-schema";
import {
  allOrdersOf,
  buildSellerReport,
  marginOf,
  type SellerPeriodNumbers,
  type SellerReportInput,
} from "./seller-report";
import { applyReportGoals, REPORT_GOALS } from "./report-goals";
import { STORE_BARS } from "./seller-report-charts";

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

const EMPTY_PERIOD: SellerPeriodNumbers = {
  summary: summary(),
  statuses: { pending: 0, paid: 0, shipped: 0, delivered: 0, cancelled: 0, returned: 0 },
  byStore: [],
  topProducts: [],
};

const NO_CASES: SellerReportInput["cases"] = {
  cost_pending: { total: 0, items: [] },
  unpaid: { total: 0, items: [] },
  cancelled: { total: 0, items: [] },
  returned: { total: 0, items: [] },
  undone_earlier: { total: 0, items: [] },
};

const CURRENT: SellerPeriodNumbers = {
  summary: summary({
    orders: 8,
    cancelledOrders: 3,
    revenueCents: 80_000,
    profitCents: 18_000,
    pendingCostOrders: 2,
    pendingCostRevenueCents: 20_000,
    averageTicketCents: 10_000,
  }),
  statuses: { pending: 1, paid: 2, shipped: 2, delivered: 4, cancelled: 2, returned: 1 },
  byStore: [
    {
      storeConnectionId: "s1",
      storeName: "Loja 1",
      marketplace: "mercado_livre",
      orders: 5,
      revenueCents: 50_000,
      profitCents: 10_000,
      pendingCostRevenueCents: 0,
    },
    {
      storeConnectionId: "s2",
      storeName: "Loja 2",
      marketplace: "mercado_livre",
      orders: 3,
      revenueCents: 30_000,
      profitCents: 8000,
      pendingCostRevenueCents: 20_000,
    },
  ],
  topProducts: [
    { title: "Vestido", units: 4, revenueCents: 40_000, imageUrl: null, categoryName: null },
  ],
};

const PREVIOUS: SellerPeriodNumbers = {
  summary: summary({
    orders: 4,
    revenueCents: 40_000,
    profitCents: 12_000,
    averageTicketCents: 10_000,
  }),
  statuses: { pending: 0, paid: 0, shipped: 0, delivered: 4, cancelled: 0, returned: 0 },
  byStore: [
    {
      storeConnectionId: "s3",
      storeName: "Loja antiga",
      marketplace: "mercado_livre",
      orders: 4,
      revenueCents: 40_000,
      profitCents: 12_000,
      pendingCostRevenueCents: 0,
    },
  ],
  topProducts: [
    { title: "Vestido", units: 1, revenueCents: 10_000, imageUrl: null, categoryName: null },
  ],
};

function input(overrides: Partial<SellerReportInput> = {}): SellerReportInput {
  return {
    current: CURRENT,
    previous: PREVIOUS,
    trend: [
      { month: "2026-09", orders: 0, profitCents: 0 },
      { month: "2026-10", orders: 8, profitCents: 18_000 },
    ],
    calendar: {
      fromDate: "2026-10-01",
      toDate: "2026-10-31",
      days: [{ date: "2026-10-04", orders: 8, revenueCents: 80_000 }],
    },
    cases: {
      ...NO_CASES,
      cancelled: {
        total: 10,
        items: [
          {
            id: "o1",
            externalOrderId: "ML-1",
            storeName: "Loja 1",
            orderedAt: new Date("2026-10-05T15:00:00Z"),
            paidAt: new Date("2026-10-05T15:00:00Z"),
            reversedAt: null,
            status: "cancelled",
            totalCents: 9900,
          },
        ],
      },
    },
    ...overrides,
  };
}

function metricRow(label: string, report = buildSellerReport(input())): ReportMetricRow {
  const row = report.indicators.find(
    (candidate) => candidate.kind === "metric" && candidate.label === label,
  );
  if (row?.kind !== "metric") {
    throw new Error(`indicador ${label} ausente`);
  }
  return row;
}

function chartOf<Kind extends ReportChart["kind"]>(
  kind: Kind,
  title?: string,
): Extract<ReportChart, { kind: Kind }> {
  const chart = buildSellerReport(input()).charts.find(
    (candidate): candidate is Extract<ReportChart, { kind: Kind }> =>
      candidate.kind === kind &&
      (title === undefined || ("title" in candidate && candidate.title === title)),
  );
  if (chart === undefined) {
    throw new Error(`gráfico ${kind} ausente`);
  }
  return chart;
}

describe("seller report", () => {
  it("splits every order of the period into sales and the rest", () => {
    const { statuses } = CURRENT;
    expect(allOrdersOf(statuses)).toBe(12);
    const sales = statuses.paid + statuses.shipped + statuses.delivered;
    expect(sales + statuses.pending + statuses.cancelled + statuses.returned).toBe(
      allOrdersOf(statuses),
    );
    expect(buildSellerReport(input()).indicators[0]).toEqual({
      kind: "group",
      label: "Pedidos do período · 12",
      note: null,
    });
  });

  it("gives each problem rate over all orders, with the base", () => {
    const cancelled = metricRow("Cancelados");
    expect(cancelled).toMatchObject({
      count: 2,
      rate: 2 / 12,
      base: "de 12 pedidos",
      previous: 0,
      sense: "lower_is_better",
    });
    expect(metricRow("Devolvidos")).toMatchObject({ count: 1, rate: 1 / 12 });
    expect(metricRow("Sem custo informado")).toMatchObject({
      count: 2,
      rate: 2 / 8,
      base: "de 8 vendas",
      previous: 0,
    });
  });

  it("shows the money of orders still awaiting payment apart from the revenue", () => {
    const report = buildSellerReport(
      input({
        current: {
          ...CURRENT,
          summary: { ...CURRENT.summary, unpaidOrders: 1, unpaidTotalCents: 10_000 },
        },
      }),
    );

    const unpaid = metricRow("Valor aguardando pagamento", report);

    expect(unpaid).toMatchObject({
      count: 10_000,
      countFormat: "cents",
      base: "1 pedido: vira venda no mês em que for pago",
      sense: "neutral",
    });
    expect(metricRow("Receita", report).count).toBe(80_000);
  });

  it("lists the orders awaiting payment among the cases", () => {
    const keys = buildSellerReport(input()).cases.map((tab) => tab.key);

    expect(keys).toEqual(["cost_pending", "unpaid", "cancelled", "returned", "undone_earlier"]);
  });

  it("computes the margin over the revenue of priced sales only", () => {
    expect(marginOf(CURRENT.summary)).toBe(18_000 / 60_000);
    expect(metricRow("Margem")).toMatchObject({ rate: 0.3, previous: 0.3 });
    expect(metricRow("Lucro").base).toBe("fora 2 vendas sem custo informado");
  });

  it("leaves rates empty when their base is zero", () => {
    const report = buildSellerReport(
      input({
        current: EMPTY_PERIOD,
        previous: EMPTY_PERIOD,
        trend: [],
        calendar: { fromDate: "2026-10-01", toDate: "2026-10-31", days: [] },
        cases: NO_CASES,
      }),
    );
    expect(report.empty).toBe(true);
    expect(metricRow("Cancelados", report).rate).toBeNull();
    expect(metricRow("Margem", report).rate).toBeNull();
    expect(metricRow("Sem custo informado", report).previous).toBeNull();
  });

  it("leaves the problems to the cases tabs instead of a separate panel", () => {
    expect(buildSellerReport(input()).attention).toBeNull();
  });

  it("compares stores sold in either period and folds the long tail", () => {
    expect(chartOf("grouped_bars", "Receita por loja").items).toEqual([
      { label: "Loja 1", current: 50_000, previous: 0 },
      { label: "Loja 2", current: 30_000, previous: 0 },
      { label: "Loja antiga", current: 0, previous: 40_000 },
    ]);
    const many = Array.from({ length: STORE_BARS + 3 }, (_, index) => ({
      storeConnectionId: `m${index}`,
      storeName: `Loja ${index}`,
      marketplace: "mercado_livre",
      orders: 1,
      revenueCents: 1000 * (index + 1),
      profitCents: 0,
      pendingCostRevenueCents: 0,
    }));
    const report = buildSellerReport(
      input({ current: { ...CURRENT, byStore: many }, previous: EMPTY_PERIOD }),
    );
    const bars = report.charts.find((chart) => chart.kind === "grouped_bars");
    const items = bars?.kind === "grouped_bars" ? bars.items : [];
    expect(items).toHaveLength(STORE_BARS + 1);
    expect(items.at(-1)?.label).toBe("Outras 3 lojas");
    const total = items.reduce((sum, item) => sum + item.current, 0);
    expect(total).toBe(many.reduce((sum, store) => sum + store.revenueCents, 0));
  });

  it("shows a month without sales as a gap in the profit trend", () => {
    expect(chartOf("trend").points).toEqual([
      { month: "2026-09", value: null },
      { month: "2026-10", value: 18_000 },
    ]);
  });

  it("splits sales against cancelled and returned orders", () => {
    expect(chartOf("split").rows[0]).toMatchObject({ yes: 8, no: 3 });
    expect(chartOf("split").rows[1]).toMatchObject({ yes: 4, no: 0 });
  });

  it("draws the whole period on the calendar with each day's sales and revenue", () => {
    const calendar = chartOf("calendar");
    expect(calendar).toMatchObject({ fromDate: "2026-10-01", toDate: "2026-10-31" });
    expect(calendar.days).toEqual([{ date: "2026-10-04", sales: 8, revenueCents: 80_000 }]);
  });

  it("gives each best-selling product its photo for the hover detail", () => {
    const [first] = chartOf("grouped_bars", "Produtos mais vendidos").items;
    expect(first?.photo).toBeDefined();
  });

  it("lists the cases with a link to the order and how many are left out", () => {
    const tab = buildSellerReport(input()).cases.find((candidate) => candidate.key === "cancelled");
    expect(tab).toMatchObject({ label: "Cancelados", more: 9 });
    expect(tab?.items[0]).toMatchObject({
      title: "Pedido ML-1",
      detail: "Loja 1",
      href: "/pedidos/o1",
    });
  });

  it("shows the sales of earlier months cancelled in this one as a negative line", () => {
    const current = {
      ...CURRENT,
      summary: {
        ...CURRENT.summary,
        reversedEarlierOrders: 1,
        reversedEarlierRevenueCents: 10_000,
      },
    };

    const row = metricRow("Cancelados de meses anteriores", buildSellerReport(input({ current })));

    expect(row).toMatchObject({
      count: -10_000,
      countFormat: "cents",
      base: "1 venda, já descontada da receita",
      previous: 0,
    });
  });

  it("leaves the earlier cancellations line out while neither month has any", () => {
    expect(() => metricRow("Cancelados de meses anteriores")).toThrow(
      "indicador Cancelados de meses anteriores ausente",
    );
  });

  it("says which sale an earlier cancellation belongs to and when it happened", () => {
    const cases = {
      ...NO_CASES,
      undone_earlier: {
        total: 1,
        items: [
          {
            id: "o2",
            externalOrderId: "ML-2",
            storeName: "Loja 1",
            orderedAt: new Date("2026-09-28T15:00:00Z"),
            paidAt: new Date("2026-09-28T15:00:00Z"),
            reversedAt: new Date("2026-10-03T15:00:00Z"),
            status: "cancelled",
            totalCents: 10_000,
          },
        ],
      },
    };

    const tab = buildSellerReport(input({ cases })).cases.find(
      (candidate) => candidate.key === "undone_earlier",
    );

    expect(tab).toMatchObject({ label: "De meses anteriores", more: 0 });
    // Intl writes "R$" with a no-break space.
    expect(tab?.items[0]?.meta).toMatch(/^−R\$\s100,00 · venda de 28\/09 · cancelada em 03\/10$/);
  });

  it("fits the stored report shape, so a closed month can be kept", () => {
    const report = buildSellerReport(input());
    expect(parseStoredReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
  });

  it("explains the profit without SellBridge's fee, which the supplier pays and resellers never see", () => {
    const report = buildSellerReport(input());

    const profitRule = report.rules.find((rule) => rule.title === "Lucro");

    expect(profitRule?.text).toBe(
      "Receita menos o custo do fornecedor, a taxa do marketplace e os reembolsos, mais as comissões recebidas.",
    );
  });
});

describe("seller report goals", () => {
  it("has a row for every indicator that takes a goal", () => {
    const report = buildSellerReport(input());

    const labels = new Set(report.indicators.map((row) => row.label));
    const missing = REPORT_GOALS.filter((goal) => !labels.has(goal.label));

    expect(missing).toEqual([]);
  });

  it("puts each goal on its row, a rate as a 0–1 share", () => {
    const goals = [
      { metric: "orders", value: 100 },
      { metric: "margin", value: 2000 },
      { metric: "cancelled", value: 500 },
    ] as const;

    const report = applyReportGoals(buildSellerReport(input()), goals, "month");

    expect(metricRow("Vendas", report).target).toEqual({ kind: "min", value: 100 });
    expect(metricRow("Margem", report).target).toEqual({ kind: "min", value: 0.2 });
    expect(metricRow("Cancelados", report).target).toEqual({ kind: "max", value: 0.05 });
    expect(metricRow("Aguardando pagamento", report).target).toBeNull();
  });

  it("shows only rate goals on a custom date range", () => {
    const goals = [
      { metric: "revenue", value: 2_000_000 },
      { metric: "returned", value: 300 },
    ] as const;

    const report = applyReportGoals(buildSellerReport(input()), goals, "range");

    expect(metricRow("Receita", report).target).toBeNull();
    expect(metricRow("Devolvidos", report).target).toEqual({ kind: "max", value: 0.03 });
  });
});
