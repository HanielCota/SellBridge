import { channelSource } from "./channel-labels";

/** Channels whose label carries a tracking code we can read back when the parcel ships. */
const TRACKING_FROM_LABEL: ReadonlySet<string> = new Set(["shopee", "mercado_livre"]);

/**
 * Whether the parcel ships on the marketplace's own label, whose code we read: the supplier then
 * marks it as shipped without typing carrier or code. A split order prints its labels in the
 * marketplace, one per parcel, and a sale typed in by hand has no order there: both type the code.
 */
export function dispatchesFromMarketplace(parcel: {
  marketplace: string;
  splitOrder: boolean;
  manualSale: boolean;
}): boolean {
  return TRACKING_FROM_LABEL.has(parcel.marketplace) && !parcel.splitOrder && !parcel.manualSale;
}

/**
 * Carrier and code of a parcel shipped on the marketplace label: what the parcel already holds,
 * else the code the marketplace gives now. Null while there is no code anywhere.
 */
export function marketplaceDispatchFields(
  parcel: { marketplace: string; carrier: string | null; trackingCode: string | null },
  codeFromMarketplace: string | null,
): { carrier: string; trackingCode: string } | null {
  const trackingCode = firstPresent(parcel.trackingCode, codeFromMarketplace);
  if (trackingCode === null) {
    return null;
  }
  const carrier =
    firstPresent(parcel.carrier, null) ?? `Envio ${channelSource(parcel.marketplace)}`;
  return { carrier, trackingCode };
}

function firstPresent(...values: readonly (string | null)[]): string | null {
  for (const value of values) {
    const trimmed = value?.trim() ?? "";
    if (trimmed !== "") {
      return trimmed;
    }
  }
  return null;
}

const CHANNEL_SUBJECTS: Readonly<Record<string, string>> = {
  shopee: "A Shopee",
  mercado_livre: "O Mercado Livre",
};

/** Why the parcel cannot ship yet, and what to do, when the marketplace has no code for it. */
export function trackingNotReadyMessage(marketplace: string): string {
  const subject = CHANNEL_SUBJECTS[marketplace] ?? "O canal de venda";
  return `${subject} ainda não liberou o código de rastreio deste pacote. Imprima a etiqueta do marketplace (botão acima) e ele aparece aqui. ${TYPE_FROM_LABEL}`;
}

const TYPE_FROM_LABEL = "Se você já tem a etiqueta, digite o código que está nela.";

/** Why the code could not be read, with the way out that does not depend on the marketplace. */
export function trackingReadFailedMessage(reason: string): string {
  return `${reason.replace(/[.!]?$/, ".")} ${TYPE_FROM_LABEL}`;
}
