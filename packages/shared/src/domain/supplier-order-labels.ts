import type { FulfillmentStatus } from "../schemas/fulfillment.ts";

/**
 * Where a parcel's marketplace label stands for the supplier, from the label records kept on the
 * parcel. Mercado Livre, Shopee and TikTok Shop hand out labels. An order split between
 * suppliers has no shared label, nor does one bought in a Mercado
 * Livre cart with another supplier's products: the marketplace gives one label per order or cart,
 * and one label cannot travel on two parcels.
 * - `waiting`: the marketplace said it has not released the label yet, within the dispatch time;
 * - `pending`: never emitted, still within the dispatch time;
 * - `late`: never emitted and the dispatch time is over, released or not: past the time the
 *   supplier must act (try again, or talk to the reseller), so a stale "waiting" never hides it;
 * - `printed`: emitted at least once.
 */
export const SUPPLIER_LABEL_STATES = ["waiting", "pending", "late", "printed"] as const;
export type SupplierLabelState = (typeof SUPPLIER_LABEL_STATES)[number];

export const SUPPLIER_LABEL_STATE_LABELS: Record<SupplierLabelState, string> = {
  waiting: "Etiqueta ainda não liberada",
  pending: "Etiqueta pendente",
  late: "Etiqueta não impressa",
  printed: "Etiqueta impressa",
};

/** The channels whose label the system emits. */
export const LABEL_MARKETPLACES = ["mercado_livre", "tiktok_shop", "shopee"] as const;

/** The channels whose labels print several at once from the order list. */
export const BATCH_LABEL_MARKETPLACES = ["mercado_livre", "shopee"] as const;

/** The one channel whose labels also print as ZPL, for Zebra printers. */
export const ZPL_LABEL_MARKETPLACE = "mercado_livre";

export function isBatchLabelMarketplace(
  marketplace: string,
): marketplace is (typeof BATCH_LABEL_MARKETPLACES)[number] {
  const marketplaces: readonly string[] = BATCH_LABEL_MARKETPLACES;
  return marketplaces.includes(marketplace);
}

export function isLabelMarketplace(
  marketplace: string,
): marketplace is (typeof LABEL_MARKETPLACES)[number] {
  const marketplaces: readonly string[] = LABEL_MARKETPLACES;
  return marketplaces.includes(marketplace);
}

export function individualLabelMessage(marketplace: string): string | null {
  if (marketplace === "tiktok_shop") {
    return "A etiqueta do TikTok Shop sai uma por vez: abra o pedido e imprima por lá.";
  }

  return null;
}

/** What the supplier does for the label of a sale the reseller typed in: no store holds it here. */
export const MANUAL_SALE_LABEL = {
  title: "Peça a etiqueta ao revendedor",
  description:
    "O revendedor registrou esta venda à mão, então a etiqueta não sai pelo SellBridge. Peça a ele o PDF da etiqueta do pedido.",
} as const;

/** Steps where the label still matters: once the parcel leaves, it was already used. */
export const LABEL_STATUSES = [
  "forwarded",
  "accepted",
  "picking",
  "ready",
] as const satisfies readonly FulfillmentStatus[];

export interface LabelRecord {
  marketplace: string;
  status: FulfillmentStatus;
  labelPrintCount: number;
  labelWaitingSince: Date | null;
  /** Whether the parcel's next step is past its time. */
  overdue: boolean;
  /** The order, or the marketplace cart it was bought in, has another supplier's parcel too. */
  splitOrder: boolean;
  /** The reseller typed the sale in: no connected store to ask the label from. */
  manualSale: boolean;
}

/** The label state of a parcel; null when there is no marketplace label to speak of. */
export function supplierLabelState(record: LabelRecord): SupplierLabelState | null {
  const statuses: readonly FulfillmentStatus[] = LABEL_STATUSES;
  if (
    !isLabelMarketplace(record.marketplace) ||
    !statuses.includes(record.status) ||
    record.splitOrder ||
    record.manualSale
  ) {
    return null;
  }
  if (record.labelPrintCount > 0) {
    return "printed";
  }
  if (record.overdue) {
    return "late";
  }
  return record.labelWaitingSince === null ? "pending" : "waiting";
}
