import { bareShopeeErrorName } from "./error-name.ts";

/**
 * Why Shopee holds an item's stock, price or status: no retry passes until the seller's promotion
 * ends, the shop leaves holiday mode or the reserved stock is released. The cause tells support
 * which one, and marks the refusal as one that waits.
 */
export const SHOPEE_PROMOTION_LOCK_CAUSE = "shopee_promotion_lock";
export const SHOPEE_HOLIDAY_MODE_CAUSE = "shopee_holiday_mode";
export const SHOPEE_RESERVED_STOCK_CAUSE = "shopee_reserved_stock";

/**
 * The reference spells these refusals in many ways (v2.product.update_stock:
 * `error_cannt_edit_stock_in_promotion`, `error_promotion_cantnot_update_stock`,
 * `error_holiday_mode_change_stock`, and `error_auth` with "Stock should be larger than reserved
 * stock."; v2.product.update_price: `error_in_item_promotion_item_price_lock`;
 * v2.product.unlist_item: `failed_reason` "Can't unlist item when item is under promotion"), so
 * the lock is read from the word they share, in the error name or in Shopee's text.
 */
const LOCKS: readonly {
  readonly cause: string;
  readonly name: RegExp | null;
  readonly text: RegExp;
}[] = [
  {
    cause: SHOPEE_PROMOTION_LOCK_CAUSE,
    name: /promotion/,
    text: /\b(?:under|in|is) promotion\b/i,
  },
  { cause: SHOPEE_HOLIDAY_MODE_CAUSE, name: /holiday/, text: /\bholiday mode\b/i },
  { cause: SHOPEE_RESERVED_STOCK_CAUSE, name: null, text: /\breserved? stock\b/i },
];

/** The lock behind a refused edit, or null when Shopee's error name and text name none. */
export function shopeeEditLockCause(error: string, text: string): string | null {
  const name = bareShopeeErrorName(error);
  const lock = LOCKS.find((each) => each.name?.test(name) === true || each.text.test(text));
  return lock?.cause ?? null;
}
