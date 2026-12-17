import { formatCep } from "@sellbridge/shared/billing-address";
import { deliveryAddressSchemaFor, type DeliveryAddress } from "@sellbridge/shared/schemas";
import { forwardErrorsByField, type ForwardErrors } from "./forward-errors";

export type ForwardStepId = "label" | "recipient" | "address" | "items" | "send";

export const FORWARD_STEP_TITLES: Record<ForwardStepId, string> = {
  label: "Etiqueta",
  recipient: "Destinatário",
  address: "Endereço",
  items: "Produtos",
  send: "Envio",
};

/** The marketplaces whose label the site fetches for the reseller (/api/pedidos/:id/etiqueta). */
const LABEL_MARKETPLACES = ["mercado_livre", "shopee", "tiktok_shop"] as const;
export type LabelMarketplace = (typeof LABEL_MARKETPLACES)[number];

export function hasMarketplaceLabel(marketplace: string | null): marketplace is LabelMarketplace {
  return LABEL_MARKETPLACES.some((candidate) => candidate === marketplace);
}

/**
 * Whether the label step reads the label by itself on opening. Shopee's waits for the click:
 * generating it can schedule the pickup, which must not happen just because the window opened.
 */
export function fetchesLabelOnOpen(marketplace: LabelMarketplace, addressFilled: boolean): boolean {
  return marketplace !== "shopee" && !addressFilled;
}

/**
 * An order with no marketplace label skips the label step: its address is typed. An order with a
 * sold item still to tie to a product opens on the products: it is what the reseller came to do.
 */
export function forwardSteps(
  marketplace: string | null,
  productsToLink = false,
): readonly ForwardStepId[] {
  const addressSteps: readonly ForwardStepId[] = hasMarketplaceLabel(marketplace)
    ? ["label", "recipient", "address"]
    : ["recipient", "address"];
  if (productsToLink) {
    return ["items", ...addressSteps, "send"];
  }
  return [...addressSteps, "items", "send"];
}

/**
 * The steps on screen: a Shopee order a supplier ships has no label step, because its label is
 * issued in the supplier's panel. Linking an item to a supplier takes the step away on the spot.
 */
export function shownForwardSteps(
  openingSteps: readonly ForwardStepId[],
  supplierMakesLabel: boolean,
): readonly ForwardStepId[] {
  if (supplierMakesLabel) {
    return openingSteps.filter((step) => step !== "label");
  }
  return openingSteps;
}

const ADDRESS_FIELDS = [
  "postalCode",
  "street",
  "number",
  "complement",
  "neighborhood",
  "city",
  "state",
] as const satisfies readonly (keyof DeliveryAddress)[];

/** The forward schema's problems with the address, one per field (a Shopee order needs no district). */
export function addressProblems(
  address: DeliveryAddress,
  marketplace: string | null = null,
): ForwardErrors {
  const parsed = deliveryAddressSchemaFor(marketplace).safeParse(address);
  return parsed.success ? {} : forwardErrorsByField(parsed.error.issues);
}

export function recipientReady(address: DeliveryAddress): boolean {
  return addressProblems(address).recipient === undefined;
}

export function addressReady(address: DeliveryAddress, marketplace: string | null = null): boolean {
  const problems = addressProblems(address, marketplace);
  return ADDRESS_FIELDS.every((field) => problems[field] === undefined);
}

/**
 * Where the window opens: on the label while the address still has to come from it; on checking
 * the recipient when the marketplace already sent a complete address.
 */
export function initialForwardStep(
  steps: readonly ForwardStepId[],
  address: DeliveryAddress,
  marketplace: string | null = null,
): ForwardStepId {
  const first = steps[0] ?? "recipient";
  if (first === "label" && addressReady(address, marketplace) && recipientReady(address)) {
    return "recipient";
  }
  return first;
}

/** The step after `current`, or null on the last one. */
export function nextForwardStep(
  steps: readonly ForwardStepId[],
  current: ForwardStepId,
): ForwardStepId | null {
  const index = steps.indexOf(current);
  return index === -1 ? null : (steps[index + 1] ?? null);
}

/** The step before `current`, or null on the first one. */
export function previousForwardStep(
  steps: readonly ForwardStepId[],
  current: ForwardStepId,
): ForwardStepId | null {
  const index = steps.indexOf(current);
  return index <= 0 ? null : (steps[index - 1] ?? null);
}

/** The address as it reads on a parcel: street line, district, city and CEP; empty parts left out. */
export function addressLines(address: DeliveryAddress): string[] {
  const streetLine = [address.street.trim(), address.number.trim()]
    .filter((part) => part !== "")
    .join(", ");
  const firstLine = [streetLine, address.complement.trim()]
    .filter((part) => part !== "")
    .join(" · ");
  const cityLine = [address.city.trim(), address.state.trim().toUpperCase()]
    .filter((part) => part !== "")
    .join("/");
  const postalCode = address.postalCode.trim();
  const lines = [
    firstLine,
    address.neighborhood.trim(),
    cityLine,
    postalCode === "" ? "" : `CEP ${formatCep(postalCode)}`,
  ];
  return lines.filter((line) => line !== "");
}
