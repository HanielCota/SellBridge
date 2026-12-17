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

/**
 * Whether the orders list tells the reseller to pay this parcel's supplier: the same parcels the
 * order window offers to pay (`checkoutRefusal`), so the list and the order never disagree.
 */
export function isParcelPaymentDue(parcel: {
  badge: SupplierPaymentBadge;
  catalogKind: "seller" | "supplier";
  shipmentStatus: FulfillmentStatus;
  orderStatus: OrderStatus;
}): boolean {
  if (parcel.catalogKind === "seller") {
    return false;
  }
  if (SETTLED_FULFILLMENT_STATUSES.includes(parcel.shipmentStatus)) {
    return false;
  }
  if (ORDERS_WITHOUT_SUPPLIER_PAYMENT.has(parcel.orderStatus)) {
    return false;
  }
  return isSupplierPaymentDue(parcel.badge);
}
