import { logger } from "@sellbridge/shared/logger";
import { SHOPEE_BANNED_NOTICE } from "@sellbridge/shared/shopee-attributes";
import { z } from "zod";
import {
  hasMarketplaceCause,
  isMarketplaceError,
  marketplaceListingEndedError,
} from "../errors.ts";
import type { StoreCredentials } from "../types.ts";
import { requestShop, type ShopeeContext } from "./client.ts";
import { SHOPEE_ITEM_BLOCKED_MESSAGE } from "./error-messages.ts";
import { bannedItemMessage, readItemViolation } from "./item-violation.ts";

/** The live item a failed update was about, so its status on Shopee can be read. */
export interface ShopeeItemLookup {
  context: ShopeeContext;
  store: StoreCredentials;
  itemId: number;
}

const ITEM_NOT_FOUND = ["error_item_not_found", "product.error_item_not_found"];
/**
 * "Item status error": Shopee refuses changes to an item that is banned, deleted or still under
 * review. Only its status tells which, so it is read before ending anything. The reference names
 * it `error_item_uneditable` (v2.product.update_stock, update_price and update_item: "Can't edit
 * this item. item status can not support editing."); production answered
 * `error_param_item_status`.
 */
const ITEM_STATUS_REFUSALS = [
  "product.error_param_item_status",
  "error_param_item_status",
  "product.error_item_uneditable",
  "error_item_uneditable",
];
const BANNED_STATUSES: ReadonlySet<string> = new Set(["BANNED"]);
const DELETED_STATUSES: ReadonlySet<string> = new Set(["SELLER_DELETE", "SHOPEE_DELETE"]);

export const SHOPEE_ITEM_NOT_FOUND_MESSAGE = "O anúncio não existe mais na Shopee.";
export const SHOPEE_ITEM_BANNED_MESSAGE = SHOPEE_BANNED_NOTICE;
export const SHOPEE_ITEM_DELETED_MESSAGE =
  "Este anúncio foi apagado na Shopee e saiu do ar. Para vender o produto de novo, clique em Tentar de novo ou remova a publicação.";

const itemStatusSchema = z.object({
  item_list: z
    .array(z.object({ item_id: z.number().int().positive(), item_status: z.string() }))
    .default([]),
});

/** Whether Shopee answered that the item does not exist. */
export function isItemNotFound(error: unknown): boolean {
  return ITEM_NOT_FOUND.some((cause) => hasMarketplaceCause(error, cause));
}

/** Whether Shopee refused the change because of the item's own status, not the request. */
function isItemStatusRefusal(error: unknown): boolean {
  if (ITEM_STATUS_REFUSALS.some((cause) => hasMarketplaceCause(error, cause))) {
    return true;
  }
  return isMarketplaceError(error) && error.message === SHOPEE_ITEM_BLOCKED_MESSAGE;
}

/** The item's status on Shopee; null when Shopee no longer lists the item at all. */
export async function readItemStatus(lookup: ShopeeItemLookup): Promise<string | null> {
  const result = await requestShop(lookup.context, {
    accessToken: lookup.store.accessToken,
    shopId: lookup.store.externalShopId,
    method: "GET",
    path: "/api/v2/product/get_item_base_info",
    payload: "response",
    schema: itemStatusSchema,
    query: { item_id_list: String(lookup.itemId) },
  });
  return result.item_list.find((item) => item.item_id === lookup.itemId)?.item_status ?? null;
}

/** Whether Shopee no longer has the item, or keeps it only as deleted. */
export function isGoneItemStatus(status: string | null): boolean {
  return status === null || DELETED_STATUSES.has(status);
}

/** The reason a publication ends for this status, or null while the item can still sell. */
export function endedItemReason(status: string | null): string | null {
  if (isGoneItemStatus(status)) {
    return SHOPEE_ITEM_DELETED_MESSAGE;
  }
  if (status !== null && BANNED_STATUSES.has(status)) {
    return SHOPEE_ITEM_BANNED_MESSAGE;
  }
  return null;
}

/**
 * The banned notice with Shopee's own reason when Shopee gives it; the plain notice otherwise, so a
 * failed reading never keeps the publication from ending.
 */
async function bannedReason(lookup: ShopeeItemLookup): Promise<string> {
  try {
    const violation = await readItemViolation(lookup);
    if (violation === null) {
      return SHOPEE_ITEM_BANNED_MESSAGE;
    }
    return bannedItemMessage(violation, lookup.context.now());
  } catch (violationError) {
    logger.warn("shopee.item_violation_unread", { itemId: lookup.itemId, error: violationError });
    return SHOPEE_ITEM_BANNED_MESSAGE;
  }
}

async function statusEndedError(lookup: ShopeeItemLookup, error: unknown): Promise<unknown> {
  try {
    const reason = endedItemReason(await readItemStatus(lookup));
    if (reason === null) {
      return error;
    }
    const message = reason === SHOPEE_ITEM_BANNED_MESSAGE ? await bannedReason(lookup) : reason;
    return marketplaceListingEndedError(message, { status: null, cause: error });
  } catch (statusError) {
    logger.warn("shopee.item_status_unread", { itemId: lookup.itemId, error: statusError });
    return error;
  }
}

/**
 * Turns a refused update to a live item into the error to throw: an item Shopee deleted or banned
 * ends the publication (see `marketplaceListingEndedError`), so it stops reading "No ar" and can
 * be published again; any other refusal is returned as it came.
 */
export async function liveUpdateFailure(
  lookup: ShopeeItemLookup,
  error: unknown,
): Promise<unknown> {
  if (isItemNotFound(error)) {
    return marketplaceListingEndedError(SHOPEE_ITEM_NOT_FOUND_MESSAGE, {
      status: null,
      cause: error,
    });
  }
  if (isItemStatusRefusal(error)) {
    return statusEndedError(lookup, error);
  }
  return error;
}
