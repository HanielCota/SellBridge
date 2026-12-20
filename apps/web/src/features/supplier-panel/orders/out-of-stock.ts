import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { SUPPLIER_OUT_OF_STOCK_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";

/** Before the label is printed: the stock question still matters to the order. */
const MARKABLE_STATUSES: readonly FulfillmentStatus[] = ["forwarded", "accepted", "picking"];

type HistoryEntry = { note: string; createdAt: Date };

/** The supplier can say "Sem estoque" while the parcel waits for its label. */
export function canMarkOutOfStock(status: FulfillmentStatus): boolean {
  return MARKABLE_STATUSES.includes(status);
}

/** The newest history entry is the supplier's "Sem estoque": any later entry clears it. */
export function isMarkedOutOfStock(events: readonly HistoryEntry[]): boolean {
  const newest = events
    .toSorted((first, second) => second.createdAt.getTime() - first.createdAt.getTime())
    .at(0);
  return newest?.note === SUPPLIER_OUT_OF_STOCK_NOTE;
}

/** What the "Sem estoque" toast says, from the products the mark zeroed. */
export function outOfStockMarkedMessage(
  zeroed: readonly { title: string; followsErp: boolean }[],
): { title: string; description?: string } {
  if (zeroed.length === 0) {
    return { title: "Avisamos o revendedor que o item está sem estoque." };
  }
  const title =
    zeroed.length === 1
      ? "Paramos as vendas do produto e avisamos o revendedor."
      : `Paramos as vendas de ${zeroed.length} produtos e avisamos o revendedor.`;
  if (!zeroed.some((product) => product.followsErp)) {
    return { title };
  }
  return {
    title,
    description:
      "O estoque deste produto vem do Bling: zere lá também, senão ele volta a vender na próxima leitura.",
  };
}
