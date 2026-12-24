import type { FulfillmentStatus, OrderStatus } from "@sellbridge/shared/schemas";
import {
  PAYABLE_FULFILLMENT_STATUSES,
  PAYABLE_ORDER_STATUSES,
  type SupplierPaymentBadge,
} from "@sellbridge/shared/shipment-payments";

/** The parcel's one tag while the reseller still owes its supplier. */
export const RESELLER_PAYMENT_DUE_LABEL = "Falta o seu pagamento";

/**
 * Whether the reseller still has to pay the parcel's supplier. The parcel's tag then says so, and the
 * payment block drops its own, so the order shows one tag instead of two that disagree.
 */
export function isSupplierPaymentDue(badge: SupplierPaymentBadge | undefined): boolean {
  return badge?.kind === "waiting";
}

interface ParcelPaymentEligibility {
  catalogKind: "seller" | "supplier";
  shipmentStatus: FulfillmentStatus;
  orderStatus: OrderStatus;
  hasPayableAmount: boolean;
}

export function isParcelEligibleForPayment(parcel: ParcelPaymentEligibility): boolean {
  if (parcel.catalogKind === "seller") {
    return false;
  }
  if (!PAYABLE_FULFILLMENT_STATUSES.includes(parcel.shipmentStatus)) {
    return false;
  }
  if (!PAYABLE_ORDER_STATUSES.includes(parcel.orderStatus)) {
    return false;
  }
  return parcel.hasPayableAmount;
}

/** Whether the list should show a payment prompt for this parcel. */
export function isParcelPaymentDue(
  parcel: ParcelPaymentEligibility & { badge: SupplierPaymentBadge },
): boolean {
  return isParcelEligibleForPayment(parcel) && isSupplierPaymentDue(parcel.badge);
}
