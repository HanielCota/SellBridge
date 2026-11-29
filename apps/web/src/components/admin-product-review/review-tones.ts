import type { ReviewKind } from "@sellbridge/shared/supplier-product-review";
import type { ProductReviewStatus } from "@sellbridge/shared/supplier-panel-catalog-status";
import type { AdminTone } from "@/components/admin-console";

/** A resubmission stands out: the reviewer checks it against the last rejection first. */
export const REVIEW_KIND_TONES: Readonly<Record<ReviewKind, AdminTone>> = {
  new: "info",
  resubmission: "warning",
  change: "neutral",
};

/** Where a product's review stands, in the team's status colors. */
export const REVIEW_STATUS_TONES: Readonly<Record<ProductReviewStatus, AdminTone>> = {
  draft: "neutral",
  in_review: "info",
  approved: "success",
  rejected: "danger",
};
