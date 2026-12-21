import { type FulfillmentStatus, MAX_PRODUCT_STOCK } from "@sellbridge/shared/schemas";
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

/** What the "Sem estoque" toast says, from the products the mark changed. */
export function outOfStockMarkedMessage(
  changes: readonly { newStock: number; followsErp: boolean }[],
): { title: string; description?: string } {
  if (changes.length === 0) {
    return { title: "Avisamos o revendedor que o item está sem estoque." };
  }
  const title = changedStockTitle(changes);
  if (!changes.some((change) => change.followsErp)) {
    return { title };
  }
  return { title, description: "Lembre de atualizar o estoque no Bling também." };
}

function changedStockTitle(changes: readonly { newStock: number }[]): string {
  if (changes.some((change) => change.newStock > 0)) {
    return "Atualizamos o estoque e avisamos o revendedor.";
  }
  if (changes.length === 1) {
    return "Paramos as vendas do produto e avisamos o revendedor.";
  }
  return `Paramos as vendas de ${changes.length} produtos e avisamos o revendedor.`;
}

const WHOLE_NUMBER = /^\d+$/;

/** The units the supplier typed as still on the shelf; null when it is not a count from 0 up. */
export function parseUnitsLeft(text: string): number | null {
  const trimmed = text.trim();
  if (!WHOLE_NUMBER.test(trimmed)) {
    return null;
  }
  const units = Number(trimmed);
  if (!Number.isSafeInteger(units) || units > MAX_PRODUCT_STOCK) {
    return null;
  }
  return units;
}
