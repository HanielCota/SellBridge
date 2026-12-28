import type { PreparationHold } from "@sellbridge/shared/receiving-rules";
import type { ShipmentOperator } from "@sellbridge/shared/schemas";

/**
 * Who prints a parcel's identification label and order sheet: whoever packs it. The supplier
 * prints them in its panel; the reseller only for a parcel she ships herself.
 */
export function printsShipmentDocuments(
  operator: ShipmentOperator,
  catalogKind: "seller" | "supplier" | undefined,
): boolean {
  return operator === "supplier" || catalogKind === "seller";
}

/** The label goes on the box to post it: none while the buyer's request to cancel is open. */
export function printsIdentificationLabel(hold: PreparationHold | null | undefined): boolean {
  return hold !== "buyer_cancel_request";
}
