import type { PreparationHold } from "@sellbridge/shared/receiving-rules";
import type { OrderStatus } from "@sellbridge/shared/schemas";
import { isParcelComingBack } from "@sellbridge/shared/supplier-panel-orders";

/** Unpaid, cancelled or returned orders: no parcel of theirs may move forward. */
const UNSHIPPABLE_ORDER_STATUSES: ReadonlySet<string> = new Set<OrderStatus>([
  "pending",
  "cancelled",
  "returned",
]);

export function isShippingBlocked(orderStatus: string): boolean {
  return UNSHIPPABLE_ORDER_STATUSES.has(orderStatus);
}
export interface SaleStopNotice {
  title: string;
  description: string;
}

/**
 * What the supplier reads when the sale stops its parcel: a cancelled sale is final (do not ship),
 * an unpaid one is something to talk over with the reseller. A parcel that had already left comes
 * back to the supplier when the sale is cancelled or returned. Null when nothing stops it.
 */
export function saleStopNotice(
  orderStatus: string,
  parcelStatus: string,
  where: "panel" | "link" = "panel",
): SaleStopNotice | null {
  if (isParcelComingBack(orderStatus, parcelStatus)) {
    return {
      title:
        orderStatus === "returned"
          ? "Venda devolvida: o produto volta para você"
          : "Venda cancelada depois do envio",
      description:
        "O pacote já tinha saído. O produto volta para você pela transportadora: quando chegar, confira se está tudo certo.",
    };
  }
  // Delivered before a cancellation, or already brought back by the carrier: nothing left to stop.
  const settled = parcelStatus === "delivered" || parcelStatus === "returned";
  if ((orderStatus === "cancelled" || orderStatus === "returned") && settled) {
    return null;
  }
  if (orderStatus === "cancelled") {
    return {
      title: "Venda cancelada: não envie",
      // Only the panel has an "Encerrados" tab to point at.
      description:
        where === "panel"
          ? "O pedido foi cancelado e passou para Encerrados. O prazo não conta mais. Se você já separou o produto, devolva ao estoque."
          : "O pedido foi cancelado. O prazo não conta mais. Se você já separou o produto, devolva ao estoque.",
    };
  }
  if (isShippingBlocked(orderStatus) && where === "link") {
    return {
      title: "Pedido sem liberação para envio",
      description:
        "O marketplace ainda não liberou este pedido. Fale com o revendedor antes de separar ou enviar.",
    };
  }
  if (isShippingBlocked(orderStatus)) {
    return {
      title: "Venda não liberada",
      description: "Fale com o revendedor antes de separar ou despachar.",
    };
  }
  return null;
}

/**
 * Nothing about the parcel may move: the sale is not released, or the parcel waits for the
 * supplier's receiving account or the reseller's payment.
 */
export function isPreparationStopped(parcel: {
  orderStatus: string;
  preparationHold?: PreparationHold | null;
}): boolean {
  return isShippingBlocked(parcel.orderStatus) || (parcel.preparationHold ?? null) !== null;
}

/**
 * The parcel waits only for the decision on the buyer's request to cancel, and it was ready to
 * leave: whoever posted it before the request must still be able to say so.
 */
export function canReportPosted(parcel: {
  orderStatus: string;
  status: string;
  preparationHold?: PreparationHold | null;
}): boolean {
  return (
    parcel.status === "ready" &&
    parcel.preparationHold === "buyer_cancel_request" &&
    !isShippingBlocked(parcel.orderStatus)
  );
}
