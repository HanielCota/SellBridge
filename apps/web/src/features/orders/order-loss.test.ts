import { formatCents } from "@sellbridge/shared/money";
import { describe, expect, it } from "vitest";
import { orderLossCents, orderLossSentence } from "./order-loss";

const BAG = {
  catalogKind: "supplier" as const,
  supplierId: "supplier-1",
  supplierName: "Ateliê",
  quantity: 1,
  unitCostCents: 20_000,
};

describe("orderLossCents", () => {
  it("tells the loss of a sale whose supplier cost rose past what the price pays", () => {
    // The walk's SIM-16: R$ 219,90 sold, R$ 30,79 of fees, R$ 206,66 to pay the supplier.
    const loss = orderLossCents({
      totalCents: 21_990,
      marketplaceFeeCents: 3_079,
      sellerShippingCents: null,
      items: [BAG],
      supplierPayCents: 20_666,
    });

    expect(loss).toBe(1_755);
  });

  it("says nothing on a sale that makes money", () => {
    const loss = orderLossCents({
      totalCents: 30_000,
      marketplaceFeeCents: 3_079,
      sellerShippingCents: null,
      items: [BAG],
      supplierPayCents: 20_666,
    });

    expect(loss).toBeNull();
  });

  it("says nothing while an item has no known cost", () => {
    const loss = orderLossCents({
      totalCents: 100,
      marketplaceFeeCents: 3_079,
      sellerShippingCents: null,
      items: [{ ...BAG, catalogKind: null, supplierId: null }],
      supplierPayCents: 0,
    });

    expect(loss).toBeNull();
  });
});

describe("orderLossSentence", () => {
  it("names the loss and what to do now and next", () => {
    expect(orderLossSentence(1_755)).toBe(
      `Esta venda dá prejuízo de ${formatCents(1_755)} com o custo atual do fornecedor. O comprador já pagou, então mande o pedido. Para as próximas vendas, ajuste o preço em Publicações.`,
    );
  });
});
