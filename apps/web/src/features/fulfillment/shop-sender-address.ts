import type { ShopeeShopAddress } from "@sellbridge/marketplaces";
import { isSupplierAddress, type SupplierAddress } from "./shopee-pickup";

function normalizedAddressText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizedStreet(street: string): string {
  return normalizedAddressText(street)
    .replace(/^av /, "avenida ")
    .replace(/^r /, "rua ")
    .replace(/^rod /, "rodovia ");
}

type AddressPart = "cep" | "street" | "number" | "complement";

/** The parts of a shop address that are not the supplier's. Names only, so they can be logged. */
export function shopAddressDifferences(
  place: ShopeeShopAddress,
  supplier: Pick<SupplierAddress, AddressPart>,
): AddressPart[] {
  const [street, numberAndComplement, ...rest] = place.address.split(",");
  const [number, ...inlineComplement] = (numberAndComplement ?? "").split(/\s+-\s+/);
  const zip = supplier.cep.replace(/\D/g, "");
  const expectedNumber = normalizedAddressText(supplier.number);
  const same: Record<AddressPart, boolean> = {
    cep: zip.length === 8 && zip === place.zipcode.replace(/\D/g, ""),
    street: street !== undefined && normalizedStreet(street) === normalizedStreet(supplier.street),
    number: expectedNumber !== "" && normalizedAddressText(number ?? "") === expectedNumber,
    complement:
      normalizedAddressText([...inlineComplement, ...rest].join(" ")) ===
      normalizedAddressText(supplier.complement),
  };
  const parts: readonly AddressPart[] = ["cep", "street", "number", "complement"];
  return parts.filter((part) => !same[part]);
}

/** Only select an address whose street, number, CEP and complement can all be confirmed. */
export function matchesShopeeSupplierAddress(
  place: ShopeeShopAddress,
  supplier: Pick<SupplierAddress, AddressPart>,
): boolean {
  return shopAddressDifferences(place, supplier).length === 0;
}

/**
 * Whether the shop address with this id is still the supplier's, by the rule the pickup step used
 * to choose it (same CEP and street number).
 */
export function isSupplierShopAddress(
  addresses: readonly ShopeeShopAddress[],
  supplier: SupplierAddress,
  addressId: number,
): boolean {
  const place = addresses.find((address) => address.addressId === addressId);
  return place !== undefined && isSupplierAddress(place, supplier);
}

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
 * be the supplier's too. The shop address must include the current street, CEP, number and unit.
 */
function isShopSenderCurrent(
  addresses: readonly ShopeeShopAddress[],
  supplier: SupplierAddress,
): boolean {
  const pickup = holding(addresses, "pickup");
  const senders = pickup.length > 0 ? pickup : holding(addresses, "default");
  const flagged = [...senders, ...holding(addresses, "return")];
  return (
    senders.length > 0 &&
    flagged.every((address) => matchesShopeeSupplierAddress(address, supplier))
  );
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
  const matches = addresses.filter((address) => matchesShopeeSupplierAddress(address, supplier));
  const [only] = matches;
  if (only === undefined) {
    return { kind: "missing" };
  }
  return matches.length === 1 ? { kind: "flag", address: only } : { kind: "ambiguous" };
}
