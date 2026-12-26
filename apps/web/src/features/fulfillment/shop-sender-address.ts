import type { ShopeeShopAddress } from "@sellbridge/marketplaces";
import { isSupplierAddress, type SupplierAddress } from "./shopee-pickup";

const FULL_WORDS: ReadonlyMap<string, string> = new Map([
  ["av", "avenida"],
  ["r", "rua"],
  ["rod", "rodovia"],
]);

/** What people write between the street and its number: "Rua X, nº 250", "Rua X, número 250". */
const NUMBER_MARKS: ReadonlySet<string> = new Set(["n", "no", "num", "numero"]);

/** Stands where a part was taken out, so the words around it are never read as one part. */
const TAKEN = "|";

/** The words of an address text, with punctuation, accents, "nº" and leading zeros gone. */
function addressWords(text: string): string[] {
  return text
    .replaceAll(/\bn[º°]/giu, " ")
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "")
    .map((word) => FULL_WORDS.get(word) ?? word.replace(/^0+(?=\d)/, ""));
}

function startsAt(words: readonly string[], part: readonly string[], start: number): boolean {
  return part.every((word, offset) => words[start + offset] === word);
}

function indexOfPart(words: readonly string[], part: readonly string[]): number {
  return part.length === 0 ? -1 : words.findIndex((_word, start) => startsAt(words, part, start));
}

/** The words without the part, or null when the part is not there as written, word after word. */
function withoutPart(words: readonly string[], part: readonly string[]): readonly string[] | null {
  const start = indexOfPart(words, part);
  return start === -1 ? null : words.toSpliced(start, part.length, TAKEN);
}

/** The supplier's number without the mark typed before it: "N 250" is 250, "S/N" stays whole. */
function supplierNumberWords(number: string): string[] {
  const words = addressWords(number);
  return words.length > 1 && NUMBER_MARKS.has(words[0] ?? "") ? words.slice(1) : words;
}

/**
 * Where the street number ends when it comes right after the street, or -1. Only the district and
 * "nº" may sit between them: a number found anywhere else can be the unit's.
 */
function endOfStreetNumber(
  words: readonly string[],
  parts: { street: readonly string[]; number: readonly string[]; district: readonly string[] },
): number {
  const streetStart = indexOfPart(words, parts.street);
  if (streetStart === -1 || parts.number.length === 0) {
    return -1;
  }
  let next = streetStart + parts.street.length;
  if (startsAt(words, parts.district, next)) {
    next += parts.district.length;
  }
  if (NUMBER_MARKS.has(words[next] ?? "")) {
    next += 1;
  }
  return startsAt(words, parts.number, next) ? next + parts.number.length : -1;
}

/** A comma between a label and its number, as in "Bloco, 1, Sala, 2": they are one part. */
const COMMA_INSIDE_PART = /(\p{L})\s*,\s*(?=\d+\s*(?:[,;]|\s[-–]\s|$))/gu;

/** The longest part first, so "Bloco 2" never takes the words of "Sala 1 Bloco 2". */
function complementParts(complement: string): string[][] {
  return complement
    .replaceAll(COMMA_INSIDE_PART, "$1 ")
    .split(/[,;]|\s[-–]\s/)
    .map(addressWords)
    .filter((part) => part.length > 0)
    .toSorted((first, second) => second.length - first.length);
}

/** What is left once every part of the complement is taken out, or null when one is not there. */
function withoutComplement(words: readonly string[], complement: string): readonly string[] | null {
  let left: readonly string[] | null = words;
  for (const part of complementParts(complement)) {
    left = left === null ? null : withoutPart(left, part);
  }
  return left;
}

export type AddressPart = "cep" | "street" | "number" | "complement";

/**
 * The parts of a shop address that are not the supplier's. Names only, so they can be logged.
 *
 * People type the line in any order and punctuation, so every word in it must be explained by the
 * supplier's street, number and complement, or by the district Shopee reports for that address. A
 * word left over is a unit the supplier does not have.
 */
export function shopAddressDifferences(
  place: ShopeeShopAddress,
  supplier: Pick<SupplierAddress, AddressPart>,
): AddressPart[] {
  const words = addressWords(place.address);
  const street = addressWords(supplier.street);
  const number = supplierNumberWords(supplier.number);
  const district = addressWords(place.district);
  const zip = supplier.cep.replaceAll(/\D/g, "");

  const streetStart = indexOfPart(words, street);
  const numberEnd = endOfStreetNumber(words, { street, number, district });
  // Without the street and its number there is no telling which words are the unit's.
  const unitWords =
    numberEnd === -1 ? words : words.toSpliced(streetStart, numberEnd - streetStart, TAKEN);
  const left = withoutComplement(unitWords, supplier.complement);
  const unexplained = left === null ? [] : (withoutPart(left, district) ?? left);
  const hasOtherUnit = numberEnd !== -1 && unexplained.some((word) => word !== TAKEN);

  const same: Record<AddressPart, boolean> = {
    cep: zip.length === 8 && zip === place.zipcode.replaceAll(/\D/g, ""),
    street: streetStart !== -1,
    number: numberEnd !== -1 || (streetStart === -1 && indexOfPart(words, number) !== -1),
    complement: left !== null && !hasOtherUnit,
  };
  const parts: readonly AddressPart[] = ["cep", "street", "number", "complement"];
  return parts.filter((part) => !same[part]);
}

/** Two of these three being the supplier's mean the shop has its address with something off. */
const PLACE_PARTS: readonly AddressPart[] = ["cep", "street", "number"];

/**
 * What to correct in the shop address closest to the supplier's; empty when every one of them is
 * somewhere else, so there is nothing to correct and the address has to be added.
 */
export function almostSupplierDifferences(
  addresses: readonly ShopeeShopAddress[],
  supplier: Pick<SupplierAddress, AddressPart>,
): AddressPart[] {
  const [closest] = addresses
    .map((address) => shopAddressDifferences(address, supplier))
    .filter((parts) => PLACE_PARTS.filter((part) => parts.includes(part)).length <= 1)
    .toSorted((first, second) => first.length - second.length);
  return closest ?? [];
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
