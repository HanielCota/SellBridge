import type { ShopeeShopAddress } from "@sellbridge/marketplaces";
import { isSupplierAddress, type SupplierAddress } from "./shopee-pickup";

/**
 * What a Shopee label needs before it is made: the shop's flagged addresses are already the
 * supplier's current one, the supplier's address is in the shop and only needs the flags, or it
 * is not there (or there twice) and the reseller must fix the shop first.
 */
export type ShopSenderPlan =
  | { kind: "current" }
  | { kind: "flag"; address: ShopeeShopAddress }
  | { kind: "missing" }
  | { kind: "ambiguous" };

function holding(
  addresses: readonly ShopeeShopAddress[],
  role: ShopeeShopAddress["roles"][number],
): ShopeeShopAddress[] {
  return addresses.filter((address) => address.roles.includes(role));
}

/**
 * Whether the shop's flagged addresses are the supplier's current one. The label's sender is the
 * pickup address, or the default one while none is flagged; a return address, when flagged, must
 * be the supplier's too. Same CEP and street number, as the pickup step compares.
 */
function isShopSenderCurrent(
  addresses: readonly ShopeeShopAddress[],
  supplier: SupplierAddress,
): boolean {
  const pickup = holding(addresses, "pickup");
  const senders = pickup.length > 0 ? pickup : holding(addresses, "default");
  const flagged = [...senders, ...holding(addresses, "return")];
  return senders.length > 0 && flagged.every((address) => isSupplierAddress(address, supplier));
}

/**
 * A Shopee label never prints, nor schedules a pickup at, an address the supplier left (meeting
 * of 2026-12-14): the supplier's current address must be the shop's pickup and return address.
 */
export function shopSenderPlan(
  addresses: readonly ShopeeShopAddress[],
  supplier: SupplierAddress,
): ShopSenderPlan {
  if (isShopSenderCurrent(addresses, supplier)) {
    return { kind: "current" };
  }
  const matches = addresses.filter((address) => isSupplierAddress(address, supplier));
  const [only] = matches;
  if (only === undefined) {
    return { kind: "missing" };
  }
  return matches.length === 1 ? { kind: "flag", address: only } : { kind: "ambiguous" };
}
