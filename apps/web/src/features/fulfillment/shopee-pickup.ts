import type { ShopeePickupChoice } from "@sellbridge/marketplaces";
import type { BillingAddress } from "@sellbridge/shared/billing-address";

/** The supplier's address, as the pickup rule needs it (`fiscalProfile.address`). */
export type SupplierAddress = Pick<
  BillingAddress,
  "cep" | "street" | "number" | "complement" | "neighborhood" | "city" | "state"
>;

/**
 * Where the carrier picks the parcel up (decision of 2026-11-27): the supplier's address, as one
 * of the pickup addresses of the reseller's Shopee shop. Never the shop's default on its own.
 */
export type SupplierPickup =
  { kind: "match"; choice: ShopeePickupChoice } | { kind: "missing" } | { kind: "ambiguous" };

const NO_NUMBER = /^s\/?n$/i;

function digits(text: string): string {
  return text.replaceAll(/\D/g, "");
}

/** "0250" and "250" are the same street number. */
function withoutLeadingZeros(number: string): string {
  return number.replace(/^0+(?=\d)/, "");
}

/** Whether Shopee's address line carries the supplier's street number as one of its numbers. */
function hasStreetNumber(line: string, streetNumber: string): boolean {
  const wanted = withoutLeadingZeros(digits(streetNumber));
  if (NO_NUMBER.test(streetNumber.trim()) || wanted === "") {
    return true;
  }
  // "1.234" in the line is the number 1234, as the supplier's "1234" or "1.234".
  const plainLine = line.replaceAll(/(\d)\.(?=\d{3}(?!\d))/g, "$1");
  const numbers = Array.from(plainLine.matchAll(/\d+/g), (found) => withoutLeadingZeros(found[0]));
  return numbers.includes(wanted);
}

function isPickupAddress(choice: ShopeePickupChoice): boolean {
  return choice.flags.some((flag) => flag.toLowerCase() === "pickup_address");
}

/** Whether a Shopee address line and CEP are the supplier's: the same CEP and street number. */
export function isSupplierAddress(
  place: { zipcode: string; address: string },
  supplier: Pick<SupplierAddress, "cep" | "number">,
): boolean {
  return (
    digits(place.zipcode) === digits(supplier.cep) &&
    hasStreetNumber(place.address, supplier.number)
  );
}

/** The shop's pickup address that is the supplier's: the same CEP and the same street number. */
export function supplierPickup(
  choices: readonly ShopeePickupChoice[],
  supplier: SupplierAddress,
): SupplierPickup {
  const matches = choices.filter((choice) => isSupplierAddress(choice, supplier));
  const [only] = matches;
  if (only === undefined) {
    return { kind: "missing" };
  }
  if (matches.length === 1) {
    return { kind: "match", choice: only };
  }
  const flagged = matches.filter(isPickupAddress);
  const [preferred] = flagged;
  return flagged.length === 1 && preferred !== undefined
    ? { kind: "match", choice: preferred }
    : { kind: "ambiguous" };
}

function formattedCep(cep: string): string {
  const value = digits(cep);
  return value.length === 8 ? `${value.slice(0, 5)}-${value.slice(5)}` : cep.trim();
}

/** The supplier's address in lines, as the person reads it and types it into Shopee. */
export function supplierAddressLines(
  address: Omit<SupplierAddress, "state"> & { state: string },
): string[] {
  const complement = address.complement.trim();
  return [
    `${address.street}, ${address.number}${complement === "" ? "" : ` - ${complement}`}`,
    `${address.neighborhood}, ${address.city} - ${address.state}`,
    `CEP ${formattedCep(address.cep)}`,
  ];
}

const SENDER_TO_REGISTER = "Peça ao revendedor para cadastrar e marcar como coleta e devolução";
const NO_LABEL_MADE = "Nenhuma etiqueta foi gerada.";

/** The refusal of a label whose shop does not have the supplier's address, with it to copy. */
export function senderToRegisterMessage(
  shopName: string,
  address: Parameters<typeof supplierAddressLines>[0],
): string {
  return `A loja ${shopName} ainda não tem o endereço atual do fornecedor cadastrado na Shopee. ${SENDER_TO_REGISTER}: ${supplierAddressLines(address).join(" · ")}. ${NO_LABEL_MADE}`;
}

/** Why the pickup step stopped the label, for support: the page shows the address, this does not. */
export function missingPickupReason(missing: { shopName: string; ambiguous: boolean }): string {
  if (missing.ambiguous) {
    return `A loja ${missing.shopName} tem mais de um endereço igual ao do fornecedor na Shopee. ${NO_LABEL_MADE}`;
  }
  return `A loja ${missing.shopName} não tem o endereço atual do fornecedor para a coleta na Shopee. ${NO_LABEL_MADE}`;
}

/** A label refusal as the logs may keep it: addresses never go there. */
export function withoutSenderAddress(reason: string): string {
  const start = reason.indexOf(`${SENDER_TO_REGISTER}: `);
  if (start === -1) {
    return reason;
  }
  return `${reason.slice(0, start)}${SENDER_TO_REGISTER}. ${NO_LABEL_MADE}`;
}

/** Shopee's pickup address in lines, as the carrier will read it. */
export function pickupAddressLines(choice: ShopeePickupChoice): string[] {
  const place = [choice.district, [choice.city, choice.state].filter(Boolean).join(" - ")]
    .filter((part) => part !== "")
    .join(", ");
  return [choice.address, place, choice.zipcode === "" ? "" : `CEP ${formattedCep(choice.zipcode)}`]
    .map((line) => line.trim())
    .filter((line) => line !== "");
}
