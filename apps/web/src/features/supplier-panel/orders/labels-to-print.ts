import type { PreparationHold } from "@sellbridge/shared/receiving-rules";
import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import {
  BATCH_LABEL_MARKETPLACE,
  type SupplierLabelState,
} from "@sellbridge/shared/supplier-order-labels";
import { isPreparationStopped } from "@/features/fulfillment/shipping-block";

/** What the next-step bar reads of a row to know whether its label still has to print. */
export interface LabelWaitRow {
  status: FulfillmentStatus;
  marketplace: string;
  labelState: SupplierLabelState | null;
  orderStatus: string;
  preparationHold?: PreparationHold | null;
}

function waitsForLabel(row: LabelWaitRow): boolean {
  return (
    (row.status === "accepted" || row.status === "picking") &&
    row.labelState !== null &&
    row.labelState !== "printed" &&
    !isPreparationStopped(row)
  );
}

/** Accepted and not printed yet, on Mercado Livre: it joins the one-click batch print. */
export function waitsForBatchLabel(row: LabelWaitRow): boolean {
  return waitsForLabel(row) && row.marketplace === BATCH_LABEL_MARKETPLACE;
}

/** Accepted and not printed yet, on Shopee or TikTok Shop: it prints one at a time. */
export function waitsForSingleLabel(row: LabelWaitRow): boolean {
  return waitsForLabel(row) && row.marketplace !== BATCH_LABEL_MARKETPLACE;
}
