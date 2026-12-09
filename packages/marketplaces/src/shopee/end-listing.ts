import { logger } from "@sellbridge/shared/logger";
import { z } from "zod";
import { hasMarketplaceCause, marketplaceError } from "../errors.ts";
import type { EndedListing, EndListingRequest, StoreCredentials } from "../types.ts";
import { requestShop, type ShopeeContext } from "./client.ts";
import { SHOPEE_HOLIDAY_MODE_CAUSE, SHOPEE_PROMOTION_LOCK_CAUSE } from "./edit-locks.ts";
import { isGoneItemStatus, readItemStatus } from "./item-gone.ts";

/** v2.product.delete_item answers with the envelope only: error, message, warning, request_id. */
const deletedSchema = z.unknown();

const ITEM_NOT_FOUND_CAUSE = "error_item_not_found";

/**
 * delete_item refusals only the seller can lift, in the reseller's words. Promotion and holiday
 * refusals come in several spellings and carry the edit-lock cause; a slash sale has its own name.
 */
const SELLER_FIXABLE_REFUSALS: ReadonlyArray<{ causes: readonly string[]; message: string }> = [
  {
    causes: [SHOPEE_PROMOTION_LOCK_CAUSE, "error_slash_price_item_delete_lock"],
    message:
      "A Shopee não deixa apagar um anúncio que está em promoção. Tire o anúncio da promoção na Central do Vendedor da Shopee e tente de novo.",
  },
  {
    causes: [SHOPEE_HOLIDAY_MODE_CAUSE],
    message:
      "A loja está em modo férias na Shopee, e assim a Shopee não deixa apagar anúncios. Desligue o modo férias e tente de novo.",
  },
  {
    causes: ["error_auth_product_is_pff"],
    message:
      "Este anúncio usa o estoque guardado pela Shopee e só pode ser apagado na Central do Vendedor da Shopee.",
  },
];

/** The Shopee item of a publication: `itemId` alone, or `itemId:modelId` for one colour. */
export function shopeeItemIdOf(externalId: string): number {
  const itemId = Number(externalId.split(":")[0]);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) {
    throw new Error(`Invalid Shopee item id in external id "${externalId}"`);
  }
  return itemId;
}

function sellerFixableRefusal(error: unknown): Error | null {
  const refusal = SELLER_FIXABLE_REFUSALS.find((candidate) =>
    candidate.causes.some((cause) => hasMarketplaceCause(error, cause)),
  );
  if (refusal === undefined) {
    return null;
  }
  return marketplaceError(refusal.message, { retryable: false, cause: error });
}

/** Whether Shopee no longer has the item; false whenever the reading fails. */
async function itemIsGone(
  context: ShopeeContext,
  store: StoreCredentials,
  itemId: number,
): Promise<boolean> {
  try {
    return isGoneItemStatus(await readItemStatus({ context, store, itemId }));
  } catch (error) {
    logger.warn("shopee.item_status_unread", { itemId, error });
    return false;
  }
}

/**
 * Deletes the whole Shopee item (every colour and size of it) with v2.product.delete_item. An item
 * Shopee no longer has, deleted there by hand for example, counts as already gone.
 */
export async function endShopeeListing(
  context: ShopeeContext,
  store: StoreCredentials,
  request: EndListingRequest,
): Promise<EndedListing> {
  const itemId = shopeeItemIdOf(request.externalId);
  try {
    await requestShop(context, {
      accessToken: store.accessToken,
      shopId: store.externalShopId,
      method: "POST",
      path: "/api/v2/product/delete_item",
      payload: "top",
      schema: deletedSchema,
      setsFinalValue: true,
      json: { item_id: itemId },
    });
    return "deleted";
  } catch (error) {
    if (hasMarketplaceCause(error, ITEM_NOT_FOUND_CAUSE)) {
      return "already_gone";
    }
    const refusal = sellerFixableRefusal(error);
    if (refusal !== null) {
      throw refusal;
    }
    if (await itemIsGone(context, store, itemId)) {
      return "already_gone";
    }
    throw error;
  }
}
