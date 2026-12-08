import { describe, expect, it } from "vitest";
import {
  SHOPEE_HOLIDAY_MODE_CAUSE,
  SHOPEE_PROMOTION_LOCK_CAUSE,
  SHOPEE_RESERVED_STOCK_CAUSE,
  shopeeEditLockCause,
} from "./edit-locks.ts";

describe("shopeeEditLockCause", () => {
  it.each([
    ["error_cannt_edit_stock_in_promotion", ""],
    ["product.error_promotion_cantnot_update_stock", ""],
    ["error_cannot_update_price_in_promotion", ""],
    ["error_unlist_in_promotion", ""],
    ["", "Can't unlist item when item is under promotion"],
    ["error_busi", "Model stock cannot be editted when item/model is promotion."],
  ])("reads a promotion lock from %s %s", (errorName, shopeeText) => {
    expect(shopeeEditLockCause(errorName, shopeeText)).toBe(SHOPEE_PROMOTION_LOCK_CAUSE);
  });

  it.each([
    ["error_holiday_mode_change_stock", ""],
    ["error_auth", "Please wait for the holiday mode set then to edit item. Please try later."],
  ])("reads holiday mode from %s %s", (errorName, shopeeText) => {
    expect(shopeeEditLockCause(errorName, shopeeText)).toBe(SHOPEE_HOLIDAY_MODE_CAUSE);
  });

  it.each([
    ["error_auth", "Total stock must be more than reserved stock."],
    ["error.param", "Can not update item with stock less than reserved stock"],
    ["error_param", "Can not update item with stock less than reserve stock"],
  ])("reads reserved stock from %s %s", (errorName, shopeeText) => {
    expect(shopeeEditLockCause(errorName, shopeeText)).toBe(SHOPEE_RESERVED_STOCK_CAUSE);
  });

  it.each([
    ["product.error_param_item_status", "Item status error"],
    ["error_server", "Something wrong. Please try later."],
    ["", ""],
  ])("names no lock for %s %s", (errorName, shopeeText) => {
    expect(shopeeEditLockCause(errorName, shopeeText)).toBeNull();
  });
});
