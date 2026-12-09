import { type AccountAddress, isSupplierPlace, type SupplierPlace } from "./buyer-address.ts";

/**
 * Where the carrier picks a store's parcels up and returns them (decision of 2026-12-09, option
 * A): the address of the store's one supplier. On Shopee SellBridge flags it when the shop already
 * has it; Mercado Livre lets only the seller change it, so the store is checked and the reseller
 * is guided.
 */
export const STORE_PICKUP_ADDRESS_RESULTS = [
  /** The store picks up at and returns to the supplier's address. */
  "ready",
  /** The supplier's address is not the store's pickup address and the reseller has to add it. */
  "missing",
  /** Shopee has the supplier's address but did not let SellBridge flag it for pickup and return. */
  "not_marked",
  /** The store sells from more than one supplier: one pickup address cannot serve them all. */
  "several_suppliers",
  /** The supplier has no address on file yet. */
  "no_supplier_address",
  /** The marketplace could not be read; nothing is known yet. */
  "unavailable",
] as const;

export type StorePickupAddressResult = (typeof STORE_PICKUP_ADDRESS_RESULTS)[number];

/**
 * Mercado Livre sends and takes returns from the account's selling address: it is right when that
 * address is the supplier's.
 */
export function judgeSellingAddress(
  addresses: readonly AccountAddress[],
  supplier: SupplierPlace,
): "ready" | "missing" {
  const selling = addresses.filter((address) => address.types.includes("selling"));
  return selling.some((address) => isSupplierPlace(address, supplier)) ? "ready" : "missing";
}
