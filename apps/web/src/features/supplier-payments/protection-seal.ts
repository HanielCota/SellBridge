import { ESCROW_RELEASE_DELAY_IN_DAYS } from "@sellbridge/shared/escrow-release";
import type { SupplierPaymentBadge } from "@sellbridge/shared/shipment-payments";

/**
 * Whether the order still promises that the money is held until the delivery: only for an Asaas
 * payment that did not come back, and not once the money went to the supplier (a refused refund
 * Asaas released, or a guarantee that ended).
 */
export function showsProtectionSeal(view: {
  protectedPayment: boolean;
  badge: SupplierPaymentBadge;
  manualRefund: { releasedToSupplier: boolean } | null;
  /** The money already went to the supplier; omitted where unknown. */
  moneyReleased?: boolean;
  /** Whether an unpaid parcel can be paid now: with nothing to pay, there is nothing to hold. */
  canPay: boolean;
}): boolean {
  if (view.badge.kind === "waiting" && !view.canPay) {
    return false;
  }
  if (!view.protectedPayment || view.badge.kind === "refunded" || view.moneyReleased === true) {
    return false;
  }
  return view.manualRefund?.releasedToSupplier !== true;
}

/**
 * The seal's words: before the delivery the money waits for it; once the parcel was cancelled or
 * came back there is no delivery to wait for, only the money still held until it is settled. After
 * the delivery, it says how long the money still waits.
 */
export function protectionSealText(badge: SupplierPaymentBadge, delivered: boolean): string {
  if (badge.kind === "refunding" || badge.kind === "held") {
    return "Pagamento protegido: o valor está guardado e não foi para o fornecedor";
  }
  if (delivered) {
    return `Pagamento protegido: liberado ao fornecedor ${ESCROW_RELEASE_DELAY_IN_DAYS} dias depois da entrega`;
  }
  return "Pagamento protegido: liberado ao fornecedor só depois da entrega";
}
