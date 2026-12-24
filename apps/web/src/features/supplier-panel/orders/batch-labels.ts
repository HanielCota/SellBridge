import {
  LABEL_STATUSES,
  MANUAL_SALE_LABEL,
  ZPL_LABEL_MARKETPLACE,
  individualLabelMessage,
  isBatchLabelMarketplace,
} from "@sellbridge/shared/supplier-order-labels";
import type { FulfillmentStatus, LabelFormat } from "@sellbridge/shared/schemas";
import { PREPARATION_HOLD_LABELS, type PreparationHold } from "@sellbridge/shared/receiving-rules";
import { isShippingBlocked } from "@/features/fulfillment/shipping-block";

/**
 * One parcel of a label batch: printed, or why not, so a partial batch is never silent.
 * `stillPreparing`: Shopee has not finished the label yet, so asking again may bring it.
 */
export type LabelItemResult =
  | { shipmentId: string; printed: true }
  | { shipmentId: string; printed: false; reason: string; stillPreparing?: boolean };

/**
 * One file of the batch: the labels of one reseller store, and of one carrier for Shopee (it
 * prints together only the labels of one carrier). `carrier` is null for Mercado Livre.
 */
export interface LabelFile {
  storeName: string;
  carrier: string | null;
  labelCount: number;
  format: LabelFormat;
  contentBase64: string;
}

export interface BatchLabelsReport {
  files: LabelFile[];
  results: LabelItemResult[];
  printedCount: number;
  failedCount: number;
}

/** What the batch knows of a selected parcel before asking the marketplace. */
export interface LabelCandidate {
  id: string;
  orderId: string;
  tenantId: string;
  status: FulfillmentStatus;
  orderStatus: string;
  storeId: string;
  shopName: string;
  marketplace: string;
  manualSale: boolean;
  preparationHold: PreparationHold | null;
}

/**
 * Why a selected parcel's label will not be asked for, read before any marketplace call so the
 * reason is plain. Null: ask the marketplace.
 */
export function labelRefusal(
  candidate: LabelCandidate | undefined,
  format: LabelFormat,
): string | null {
  if (candidate === undefined) {
    return "Pedido fora da sua lista. Atualize a página.";
  }
  if (candidate.manualSale) {
    return MANUAL_SALE_LABEL.description;
  }
  if (!isBatchLabelMarketplace(candidate.marketplace)) {
    return (
      individualLabelMessage(candidate.marketplace) ??
      "Este canal não tem etiqueta do marketplace: use a sua própria."
    );
  }
  if (format !== "pdf" && candidate.marketplace !== ZPL_LABEL_MARKETPLACE) {
    return "A Shopee entrega a etiqueta só em PDF. Para imprimir esta, escolha a impressora comum.";
  }
  if (isShippingBlocked(candidate.orderStatus)) {
    return "Venda sem liberação para envio.";
  }
  if (candidate.preparationHold !== null) {
    return `${PREPARATION_HOLD_LABELS[candidate.preparationHold]}.`;
  }
  const statuses: readonly FulfillmentStatus[] = LABEL_STATUSES;
  if (!statuses.includes(candidate.status)) {
    return "Este pedido já saiu: a etiqueta não é mais emitida.";
  }
  return null;
}

/** The selected parcels split into refusals and, per reseller store, the ones to print. */
export function planLabelBatch(
  shipmentIds: readonly string[],
  candidates: readonly LabelCandidate[],
  format: LabelFormat,
) {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const refused: LabelItemResult[] = [];
  const printable: LabelCandidate[] = [];
  for (const shipmentId of shipmentIds) {
    const candidate = byId.get(shipmentId);
    const reason = labelRefusal(candidate, format);
    if (reason !== null || candidate === undefined) {
      refused.push({ shipmentId, printed: false, reason: reason ?? "Pedido não encontrado." });
      continue;
    }
    printable.push(candidate);
  }
  const stores = new Map<string, LabelCandidate[]>();
  for (const candidate of printable) {
    const group = stores.get(candidate.storeId);
    if (group === undefined) {
      stores.set(candidate.storeId, [candidate]);
      continue;
    }
    group.push(candidate);
  }
  return { refused, stores: [...stores.values()] };
}
