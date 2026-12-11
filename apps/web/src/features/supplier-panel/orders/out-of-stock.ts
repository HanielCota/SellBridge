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
