import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SupplierPeriodSummary } from "./supplier-period-summary";

const points = [
  { date: "2026-10-20", receivableCents: 12_000 },
  { date: "2026-10-21", receivableCents: 4_000 },
];

function textOf(markup: string): string {
  return markup.replaceAll(/<[^>]+>/g, "");
}

function render(situation: "sold" | "lost", previousOrders: number): string {
  return textOf(
    renderToStaticMarkup(
      <SupplierPeriodSummary
        current={{ receivableCents: 16_000, orders: 3 }}
        previous={{ receivableCents: previousOrders * 5_000, orders: previousOrders }}
        points={points}
        bucket="day"
        fromDate="2026-10-20"
        situation={situation}
      />,
    ),
  );
}

describe("SupplierPeriodSummary", () => {
  it("says the previous period had no sales without calling them the first ever", () => {
    const text = render("sold", 0);

    expect(text).toMatch(/Você vendeu R\$\s160 no período, e nada no período anterior/);
    expect(text).not.toContain("primeiras vendas");
  });

  it("reads cancelled and returned orders as money left out, never as sales or a best day", () => {
    for (const previousOrders of [0, 2]) {
      const text = render("lost", previousOrders);
      expect(text).toMatch(/Ficaram de fora R\$\s160 no período/);
      expect(text).toContain("3 pedidos cancelados ou devolvidos");
      expect(text).not.toContain("primeiras vendas");
      expect(text).not.toContain("em pedidos");
      expect(text).not.toContain("melhor dia");
    }
  });

  it("says no order was lost when the lost filter finds none", () => {
    const text = textOf(
      renderToStaticMarkup(
        <SupplierPeriodSummary
          current={{ receivableCents: 0, orders: 0 }}
          previous={{ receivableCents: 0, orders: 0 }}
          points={points}
          bucket="day"
          fromDate="2026-10-20"
          situation="lost"
        />,
      ),
    );
    expect(text).toContain("Nenhum pedido cancelado ou devolvido no período.");
  });
});

describe("SupplierPeriodSummary with earlier sales taken back", () => {
  it("says what the period sold, net, and what earlier cancellations took off", () => {
    const text = textOf(
      renderToStaticMarkup(
        <SupplierPeriodSummary
          current={{
            receivableCents: 8_000,
            orders: 3,
            undoneEarlierOrders: 1,
            undoneEarlierReceivableCents: 8_000,
          }}
          previous={{ receivableCents: 16_000, orders: 3 }}
          points={points}
          bucket="day"
          fromDate="2026-10-20"
          situation="sold"
        />,
      ),
    );

    // The same net amount as the tiles and the chart beside the sentence.
    expect(text).toMatch(/Você vendeu R\$\s80 no período/);
    expect(text).toMatch(
      /Já descontamos R\$\s80 de 1 venda de antes, cancelada ou devolvida no período\./,
    );
  });
});
