import { computeOrderFinance } from "@sellbridge/shared/finance";
import { formatCents } from "@sellbridge/shared/money";
import type { NextStepItem } from "./order-next-step";

/** A paid order still waiting to be forwarded. */
export interface OrderLossInput {
  totalCents: number;
  marketplaceFeeCents: number;
  sellerShippingCents: number | null;
  items: readonly NextStepItem[];
  /** What the reseller will pay the suppliers, the payment fee inside (`supplierCostCents`). */
  supplierPayCents: number;
}

function knownCostOf(item: NextStepItem): number | null {
  if (item.catalogKind === "seller") {
    return item.unitCostCents;
  }
  return item.supplierId === null ? null : item.unitCostCents;
}

/**
 * How much the sale loses, by the order page's money rule (`computeOrderFinance`), counting what
 * the reseller will pay the suppliers; null when it makes money or a cost is still unknown.
 */
export function orderLossCents(input: OrderLossInput): number | null {
  const supplierItemsCents = input.items
    .filter((item) => item.catalogKind === "supplier")
    .reduce((sum, item) => sum + item.unitCostCents * item.quantity, 0);
  const finance = computeOrderFinance({
    status: "paid",
    totalCents: input.totalCents,
    marketplaceFeeCents: input.marketplaceFeeCents,
    sellerShippingCents: input.sellerShippingCents,
    items: input.items.map((item) => ({
      quantity: item.quantity,
      knownUnitCostCents: knownCostOf(item),
    })),
    payerFeeCents: Math.max(input.supplierPayCents - supplierItemsCents, 0),
    adjustments: [],
  });
  if (finance.costPending || finance.profitCents >= 0) {
    return null;
  }
  return -finance.profitCents;
}

/** The warning the next step and the last forward step show on a sale that loses money. */
export function orderLossSentence(lossCents: number): string {
  return `Esta venda dá prejuízo de ${formatCents(lossCents)} com o custo atual do fornecedor. O comprador já pagou, então mande o pedido. Para as próximas vendas, ajuste o preço em Publicações.`;
}
