import type { SupplierPaymentBadge } from "@sellbridge/shared/shipment-payments";

/** The parcel's one tag while the reseller still owes its supplier. */
export const RESELLER_PAYMENT_DUE_LABEL = "Falta o seu pagamento";

/**
 * Whether the reseller still has to pay the parcel's supplier. The parcel's tag then says so, and the
 * payment block drops its own, so the order shows one tag instead of two that disagree.
 */
export function isSupplierPaymentDue(badge: SupplierPaymentBadge | undefined): boolean {
  return badge?.kind === "waiting";
}
