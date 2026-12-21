import { z } from "zod";

/**
 * Why a publication is paused, stored with it (`listing_targets.pause_reason`). The column is
 * text, not a database enum, so a new reason (such as a cost rise) only needs a line here.
 */
export const LISTING_PAUSE_REASONS = [
  "seller",
  "store_disconnected",
  "supplier_unavailable",
  "product_archived",
  "store_supplier_changed",
  "price_below_floor",
  "removal_refused",
  "marketplace_paused",
  "marketplace_review",
] as const;

export type ListingPauseReason = (typeof LISTING_PAUSE_REASONS)[number];

export const listingPauseReasonSchema = z.enum(LISTING_PAUSE_REASONS);

/** The reason as the reseller reads it on the listing card. */
export const LISTING_PAUSE_REASON_LABELS: Readonly<Record<ListingPauseReason, string>> = {
  seller: "Pausado por você",
  store_disconnected: "Pausado quando a loja foi desconectada",
  supplier_unavailable: "Pausado porque o fornecedor tirou o produto de venda",
  product_archived: "Pausado porque o produto foi arquivado",
  store_supplier_changed: "Pausado porque a loja passou a vender outro fornecedor",
  price_below_floor:
    "Pausado porque o preço não cobre o custo e as taxas. Ajuste o preço e ele volta a vender sozinho.",
  removal_refused: "Pausado porque a loja não deixou excluir. O motivo está abaixo.",
  marketplace_paused:
    "Pausado no Mercado Livre. Veja o motivo no anúncio de lá; volta sozinho quando reativar.",
  marketplace_review:
    "Pausado pelo Mercado Livre, que está revisando o anúncio. Volta sozinho quando ele liberar.",
};

/**
 * Pauses the marketplace itself put on the item. SellBridge only mirrors them: the stock keeps
 * syncing, so the item comes back with units the moment the marketplace releases it.
 */
export const MARKETPLACE_HOLD_REASONS = [
  "marketplace_paused",
  "marketplace_review",
] as const satisfies readonly ListingPauseReason[];

export type MarketplaceHoldReason = (typeof MARKETPLACE_HOLD_REASONS)[number];

/** Whether the pause is one the marketplace holds, not one SellBridge or the reseller set. */
export function isMarketplaceHold(reason: string | null): boolean {
  return MARKETPLACE_HOLD_REASONS.some((hold) => hold === reason);
}

/** A stored reason, or null when there is none or it is not one this version knows. */
export function readListingPauseReason(
  value: string | null | undefined,
): ListingPauseReason | null {
  const parsed = listingPauseReasonSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Reconnecting the store offers to resume only what the disconnection paused. */
export function resumesOnReconnection(reason: ListingPauseReason | null): boolean {
  return reason === "store_disconnected";
}
