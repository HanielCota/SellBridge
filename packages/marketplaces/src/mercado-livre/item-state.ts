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

/** Why the publication ended on Mercado Livre, or null while the item may still sell. */
export function endedItemReason(state: {
  status: string;
  subStatus: readonly string[];
}): string | null {
  if (state.status !== ENDED_ITEM_STATUS) {
    return null;
  }
  if (state.subStatus.includes(DELETED_SUB_STATUS)) {
    return ITEM_DELETED_MESSAGE;
  }
  return ITEM_CLOSED_MESSAGE;
}

function itemContext(config: MercadoLivreConfig): MercadoLivreContext {
  return {
    config,
    fetchImplementation: config.fetchImplementation ?? fetch,
    now: config.now ?? (() => new Date()),
  };
}

/**
 * Reads an item of the store again and tells whether it ended on Mercado Livre.
 *
 * @returns The reason shown to the reseller, or null while the item may still sell or is not the
 * store's.
 * @throws {AppError} EXTERNAL_PROVIDER when Mercado Livre cannot be read now.
 */
export async function readMercadoLivreItemEnding(
  config: MercadoLivreConfig,
  store: StoreCredentials,
  itemId: string,
): Promise<string | null> {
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
  return endedItemReason({ status: item.status, subStatus: item.sub_status ?? [] });
}
