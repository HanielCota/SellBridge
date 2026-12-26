import type { FulfillmentStatus, LabelFormat } from "../schemas/fulfillment.ts";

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
    "O revendedor registrou esta venda à mão e ainda não enviou a etiqueta. Peça a ele para enviar o arquivo na página do pedido: ele aparece aqui para imprimir.",
} as const;

/** Steps where the label still matters: once the parcel leaves, it was already used. */
export const LABEL_STATUSES = [
  "forwarded",
  "accepted",
  "picking",
  "ready",
] as const satisfies readonly FulfillmentStatus[];

/** What decides where a parcel's label comes from. */
export interface LabelSource {
  marketplace: string;
  /** The order, or the marketplace cart it was bought in, has another supplier's parcel too. */
  splitOrder: boolean;
  /** The reseller typed the sale in: no connected store to ask the label from. */
  manualSale: boolean;
  /** The label file the reseller sent for this parcel of a typed sale; null without one. */
  resellerLabelFormat: LabelFormat | null;
}

/**
 * Whether the supplier prints this parcel's label here: the marketplace's, or on a sale typed in
 * by hand the file the reseller sent, one per parcel even when two suppliers share the sale.
 */
export function hasPrintableLabel(source: LabelSource): boolean {
  if (source.manualSale) {
    return source.resellerLabelFormat !== null;
  }
  return isLabelMarketplace(source.marketplace) && !source.splitOrder;
}

export interface LabelRecord extends LabelSource {
  status: FulfillmentStatus;
  labelPrintCount: number;
  labelWaitingSince: Date | null;
  /** Whether the parcel's next step is past its time. */
  overdue: boolean;
}

/** The label state of a parcel; null when there is no label to print here. */
export function supplierLabelState(record: LabelRecord): SupplierLabelState | null {
  const statuses: readonly FulfillmentStatus[] = LABEL_STATUSES;
  if (!hasPrintableLabel(record) || !statuses.includes(record.status)) {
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
