import type { MarketplaceHoldReason } from "@sellbridge/shared/listing-pause-reasons";
import { logger } from "@sellbridge/shared/logger";
import type { StoreCredentials } from "../types.ts";
import { type MercadoLivreConfig, type MercadoLivreContext, requestJson } from "./client.ts";
import { ITEM_CLOSED_MESSAGE, ITEM_DELETED_MESSAGE } from "./error-messages.ts";
import { itemStateSchema } from "./schemas.ts";

/**
 * A closed item never reopens; a deleted one is closed with the "deleted" sub-status (the
 * `status=closed` and `sub_status=deleted` filters of "Busca de itens"). Every other state
 * (active, paused, under_review, inactive…) may still sell or come back, so it keeps the listing.
 */
const ENDED_ITEM_STATUS = "closed";
const DELETED_SUB_STATUS = "deleted";
/**
 * A paused item with no units is paused by its own stock: SellBridge sends zero while it holds a
 * listing, and the stock sync brings it back, so it is not a hold of Mercado Livre.
 */
const OUT_OF_STOCK_SUB_STATUS = "out_of_stock";

/** What the item's state on Mercado Livre means for its SellBridge publications. */
export type MarketplaceItemState =
  | { kind: "ended"; reason: string }
  | { kind: "held"; reason: MarketplaceHoldReason }
  | { kind: "live" }
  | { kind: "unchanged" };

interface ItemStatus {
  status: string;
  subStatus: readonly string[];
}

/** Why the publication ended on Mercado Livre, or null while the item may still sell. */
export function endedItemReason(state: ItemStatus): string | null {
  if (state.status !== ENDED_ITEM_STATUS) {
    return null;
  }
  if (state.subStatus.includes(DELETED_SUB_STATUS)) {
    return ITEM_DELETED_MESSAGE;
  }
  return ITEM_CLOSED_MESSAGE;
}

function isReviewWarning(state: ItemStatus): boolean {
  return state.subStatus.length === 1 && state.subStatus.includes("warning");
}

/** The hold Mercado Livre put on the item (moderation or a pause there), or null while it sells. */
export function heldItemReason(state: ItemStatus): MarketplaceHoldReason | null {
  if (state.status === "inactive" || (state.status === "under_review" && !isReviewWarning(state))) {
    return "marketplace_review";
  }
  if (
    state.status === "payment_required" ||
    (state.status === "paused" && !state.subStatus.includes(OUT_OF_STOCK_SUB_STATUS))
  ) {
    return "marketplace_paused";
  }
  return null;
}

/** Reads the item state from its status and sub-statuses. */
export function itemStateOf(state: ItemStatus): MarketplaceItemState {
  const endedReason = endedItemReason(state);
  if (endedReason !== null) {
    return { kind: "ended", reason: endedReason };
  }
  const heldReason = heldItemReason(state);
  if (heldReason !== null) {
    return { kind: "held", reason: heldReason };
  }
  // Stock pauses clear on replenishment. Unknown states are not evidence that a hold ended.
  const canSell =
    state.status === "active" ||
    (state.status === "paused" && state.subStatus.includes(OUT_OF_STOCK_SUB_STATUS)) ||
    (state.status === "under_review" && isReviewWarning(state));
  return canSell ? { kind: "live" } : { kind: "unchanged" };
}

function itemContext(config: MercadoLivreConfig): MercadoLivreContext {
  return {
    config,
    fetchImplementation: config.fetchImplementation ?? fetch,
    now: config.now ?? (() => new Date()),
  };
}

/**
 * Reads an item of the store again and tells whether it ended, is held by Mercado Livre or sells.
 *
 * @returns Null when the item is not the store's.
 * @throws {AppError} EXTERNAL_PROVIDER when Mercado Livre cannot be read now.
 */
export async function readMercadoLivreItemState(
  config: MercadoLivreConfig,
  store: StoreCredentials,
  itemId: string,
): Promise<MarketplaceItemState | null> {
  const item = await requestJson(itemContext(config), {
    schema: itemStateSchema,
    path: `/items/${encodeURIComponent(itemId)}`,
    init: { accessToken: store.accessToken },
  });
  if (String(item.seller_id) !== store.externalShopId || item.id !== itemId) {
    logger.warn("mercado_livre.item_not_of_store", {
      externalShopId: store.externalShopId,
      itemId,
    });
    return null;
  }
  return itemStateOf({ status: item.status, subStatus: item.sub_status ?? [] });
}
