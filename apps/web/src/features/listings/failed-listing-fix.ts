import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import { isCoverChoiceNeeded } from "@sellbridge/shared/listing-ai";
import { canEditListingTitle } from "@sellbridge/shared/listing-rules";
import { isShopeeBannedNotice } from "@sellbridge/shared/shopee-attributes";
import { formatShortDate } from "@/lib/relative-time";

/** What a refused listing's card offers beside "Tentar de novo". */
export type FailedListingFix =
  | { kind: "supplier" }
  | { kind: "supplier_notified"; notifiedAt: Date }
  | { kind: "title" }
  | { kind: "delete" }
  | { kind: "cover" }
  | { kind: "closed" }
  | { kind: "retry" };

/**
 * The supplier's data missing: tell the supplier (once). The title refused, and still
 * editable: correct it. Shopee banned the item: delete the publication, since a retry would
 * publish a copy beside the banned item. The AI cover stopped: ask the AI again. Anything else, or a refusal saved before who fixes it was recorded:
 * only the retry. An ended publication has no fix: the product is published anew.
 */
export function failedListingFix(row: ListingOverviewRow): FailedListingFix {
  const failed = row.stores.filter((store) => store.status === "error" && !store.closed);
  if (failed.length === 0 && row.stores.some((store) => store.closed)) {
    return { kind: "closed" };
  }
  if (failed.some((store) => isShopeeBannedNotice(store.errorReason))) {
    return { kind: "delete" };
  }
  if (failed.some((store) => isCoverChoiceNeeded(store.errorReason))) {
    return { kind: "cover" };
  }
  const supplierStores = failed.filter((store) => store.errorFixedBy === "supplier");
  if (supplierStores.length > 0) {
    const notified = supplierStores.map((store) => store.supplierNotifiedAt);
    const waiting = notified.some((at) => at === null);
    const [first] = notified;
    if (waiting || first === undefined || first === null) {
      return { kind: "supplier" };
    }
    return { kind: "supplier_notified", notifiedAt: first };
  }
  const titleRefused = failed.some((store) => store.errorFixedBy === "title");
  if (titleRefused && canEditListingTitle(row.stores)) {
    return { kind: "title" };
  }
  return { kind: "retry" };
}

/**
 * Whether "Tentar de novo" is the second way out of the refusal, kept in the card's menu: the
 * card shows one button, the fix (telling the supplier, correcting the title).
 */
export function hasSecondaryRetry(fix: FailedListingFix): boolean {
  return fix.kind === "supplier" || fix.kind === "title";
}

/** The refusal's reason as the card's state tells it, with when the supplier was told, if so. */
export function stoppedReasonText(reason: string, fix: FailedListingFix): string {
  if (fix.kind !== "supplier_notified") {
    return reason;
  }
  return `${reason}\nFornecedor avisado em ${formatShortDate(fix.notifiedAt)}.`;
}
