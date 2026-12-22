import { channelSource } from "./channel-labels";

/** Where the read of the code stands, on a parcel whose marketplace is asked for it. */
export type ChannelCodeLookup =
  | { kind: "searching" }
  | { kind: "found"; trackingCode: string }
  | { kind: "missing"; reason: string };

/** What the channel already gives the dispatch form of a parcel still with the supplier. */
export interface ChannelDispatch {
  /** "do Mercado Livre" when the channel sent the tracking code; null otherwise. */
  trackingFromChannel: string | null;
  carrier: string | null;
  trackingCode: string | null;
  /** Where the code comes from while the channel has not sent it yet. */
  trackingHint: string | null;
}

/**
 * Fills the dispatch with what the channel sent. A marketplace may send the code without naming
 * the carrier: the parcel then travels on the channel's own label, so the channel is the carrier,
 * and the supplier does not have to type anything.
 */
export function channelDispatch(parcel: {
  marketplace: string;
  carrier: string | null;
  trackingCode: string | null;
  dispatched: boolean;
  /** The channel hands out the label (and with it the code) for this parcel. */
  labelFromChannel: boolean;
  /** The code read from the marketplace now; null where it is not asked for. */
  lookup: ChannelCodeLookup | null;
}): ChannelDispatch {
  const { carrier, trackingCode, lookup } = parcel;
  const own = { trackingFromChannel: null, carrier, trackingCode, trackingHint: null };
  if (parcel.dispatched) {
    return own;
  }
  const source = channelSource(parcel.marketplace);
  const channelCarrier = carrier ?? `Envio ${source}`;
  const channelCode = trackingCode ?? (lookup?.kind === "found" ? lookup.trackingCode : null);
  if (channelCode !== null) {
    return {
      trackingFromChannel: source,
      carrier: channelCarrier,
      trackingCode: channelCode,
      trackingHint: null,
    };
  }
  if (!parcel.labelFromChannel) {
    return own;
  }
  if (lookup !== null) {
    const hint = lookup.kind === "missing" ? lookup.reason : "Buscando o código...";
    return { ...own, carrier: channelCarrier, trackingHint: hint };
  }
  return {
    ...own,
    trackingHint: `O código chega ${source} depois que você imprime a etiqueta do marketplace. Se não aparecer aqui, copie o código que está na etiqueta.`,
  };
}
