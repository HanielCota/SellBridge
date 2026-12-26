import type { StoreCredentials } from "../types.ts";
import type { ShopeeContext } from "./client.ts";
import { shopeeItemIdOf } from "./end-listing.ts";
import { endedItemReason, isGoneItemStatus, isItemNotFound, readItemStatus } from "./item-gone.ts";
import { findPublishedItem } from "./listings.ts";

/**
 * How an item stands on Shopee: `selling` to buyers, `hidden` (unlisted or under review),
 * `banned` by Shopee, or `gone` (deleted, or never created).
 */
export type ShopeeItemStanding = "selling" | "hidden" | "banned" | "gone";

/** The item by the id Shopee gave it, or by the key its publication sent when none came back. */
export type ShopeeItemReference =
  { readonly externalId: string } | { readonly publicationKey: string };

function standingOf(status: string | null): ShopeeItemStanding {
  if (isGoneItemStatus(status)) {
    return "gone";
  }
  if (endedItemReason(status) !== null) {
    return "banned";
  }
  return status === "NORMAL" ? "selling" : "hidden";
}

/**
 * Asks Shopee how an item stands, changing nothing there. A refused or failed reading throws: it
 * never counts as an item that is gone.
 */
export async function readItemStanding(
  context: ShopeeContext,
  store: StoreCredentials,
  reference: ShopeeItemReference,
): Promise<ShopeeItemStanding> {
  const itemId =
    "externalId" in reference
      ? shopeeItemIdOf(reference.externalId)
      : await findPublishedItem(context, store, reference.publicationKey);
  if (itemId === undefined) {
    return "gone";
  }
  try {
    return standingOf(await readItemStatus({ context, store, itemId }));
  } catch (error) {
    if (isItemNotFound(error)) {
      return "gone";
    }
    throw error;
  }
}
