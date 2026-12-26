import type { PreparationHold } from "@sellbridge/shared/receiving-rules";
import type { FulfillmentStatus, LabelFormat } from "@sellbridge/shared/schemas";
import {
  isBatchLabelMarketplace,
  type SupplierLabelState,
} from "@sellbridge/shared/supplier-order-labels";
import { isPreparationStopped } from "@/features/fulfillment/shipping-block";

/** What the next-step bar reads of a row to know whether its label still has to print. */
export interface LabelWaitRow {
  status: FulfillmentStatus;
  marketplace: string;
  resellerLabelFormat: LabelFormat | null;
  labelState: SupplierLabelState | null;
  orderStatus: string;
  preparationHold?: PreparationHold | null;
}

/** Whether a parcel with a label can join a batch: all but TikTok Shop's own label. */
export function printsInBatch(
  row: Pick<LabelWaitRow, "marketplace" | "resellerLabelFormat">,
): boolean {
  return row.resellerLabelFormat !== null || isBatchLabelMarketplace(row.marketplace);
}

function waitsForLabel(row: LabelWaitRow): boolean {
  return (
    (row.status === "accepted" || row.status === "picking") &&
    row.labelState !== null &&
    row.labelState !== "printed" &&
    !isPreparationStopped(row)
  );
}

/** Accepted and not printed yet, on a channel that prints in batches: it joins the one-click print. */
export function waitsForBatchLabel(row: LabelWaitRow): boolean {
  return waitsForLabel(row) && printsInBatch(row);
}

/** Accepted and not printed yet, on TikTok Shop: it prints one at a time. */
export function waitsForSingleLabel(row: LabelWaitRow): boolean {
  return waitsForLabel(row) && !printsInBatch(row);
}
