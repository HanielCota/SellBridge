import {
  SETTLED_FULFILLMENT_STATUSES,
  type FulfillmentStatus,
  type OrderStatus,
} from "@sellbridge/shared/schemas";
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

/** Orders whose supplier is not paid from the list: the buyer has not paid, or the sale ended. */
const ORDERS_WITHOUT_SUPPLIER_PAYMENT: ReadonlySet<OrderStatus> = new Set([
  "pending",
  "cancelled",
  "returned",
]);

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
  if (SETTLED_FULFILLMENT_STATUSES.includes(parcel.shipmentStatus)) {
    return false;
  }
  if (ORDERS_WITHOUT_SUPPLIER_PAYMENT.has(parcel.orderStatus)) {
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
