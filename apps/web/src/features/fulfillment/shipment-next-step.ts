import {
  FULFILLMENT_NEXT,
  type FulfillmentStatus,
  type ShipmentOperator,
} from "@sellbridge/shared/schemas";

/** Shown to the reseller while a supplier's parcel waits for the accept, in place of a button. */
export const RESELLER_WAITS_FOR_ACCEPT =
  "Quem aceita este pedido é o fornecedor. Pedido pago e liberado é aceito sozinho em até 1 minuto.";

/**
 * The step the panel offers next. The supplier's part ends at dispatch, and the accept of a
 * supplier's parcel is the supplier's (or the automatic one), never the reseller's.
 */
export function shipmentNextStep(
  status: FulfillmentStatus,
  actsAs: ShipmentOperator,
  catalogKind: "seller" | "supplier" | undefined,
): FulfillmentStatus | null {
  const next = FULFILLMENT_NEXT[status];
  if (actsAs === "supplier" && next === "delivered") {
    return null;
  }
  if (actsAs === "reseller" && catalogKind === "supplier" && next === "accepted") {
    return null;
  }
  return next;
}

/** Whether the reseller sees a supplier's parcel still waiting for the supplier's accept. */
export function resellerWaitsForAccept(
  status: FulfillmentStatus,
  actsAs: ShipmentOperator,
  catalogKind: "seller" | "supplier" | undefined,
): boolean {
  return actsAs === "reseller" && catalogKind === "supplier" && status === "forwarded";
}
