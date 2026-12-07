import { describe, expect, it } from "vitest";
import {
  explainShopeeError,
  SHOPEE_ITEM_BLOCKED_MESSAGE,
  shopeeFixedBy,
} from "./error-messages.ts";

const DUPLICATE_LISTING =
  "This product duplicates another in your shop. Please modify it or remove the duplicate.";

describe("a listing Shopee calls a duplicate of another in the shop", () => {
  it("tells the reseller to remove the repeated listing or change the title", () => {
    const explained = explainShopeeError("product.error_busi", DUPLICATE_LISTING, 200);

    expect(explained).toContain("já tem um anúncio igual a este");
    expect(explained).not.toContain("duplicates");
  });

  it("offers the title fix to the reseller", () => {
    expect(shopeeFixedBy("product.error_busi", DUPLICATE_LISTING)).toBe("title");
  });
});

describe("explainShopeeError", () => {
  it("closes the quote right after Shopee's last word when its text is cut at a space", () => {
    const message = `${"a".repeat(159)} rest of Shopee's text`;

    const explained = explainShopeeError("product.error_other", message, 400);

    expect(explained).toBe(
      `A Shopee recusou a operação e disse: "${"a".repeat(159)}" (código product.error_other). Fale com o suporte do SellBridge informando esse código.`,
    );
  });

  it("tells the reseller to fix an item Shopee blocked in the Seller Centre", () => {
    const message =
      "All the fields cannot be updated because the product 22912345678 status is abnormal";

    const explained = explainShopeeError("product.error_busi", message, 200);

    expect(explained).toBe(SHOPEE_ITEM_BLOCKED_MESSAGE);
  });

  it("explains a known error the same way when Shopee puts the module in front of its name", () => {
    const message = "The total API call number made by your APP has reached the daily limit";

    const explained = explainShopeeError("common.error_limit", message, 200);

    expect(explained).toBe(explainShopeeError("error_limit", message, 200));
    expect(explained).toBe(
      "A Shopee atingiu o limite de chamadas do dia. Tentaremos de novo mais tarde.",
    );
  });

  it("tells the reseller the new price has not reached Shopee yet and will be sent again", () => {
    const explained = explainShopeeError(
      "product.error_update_price_fail",
      "Update price failed, please try later.",
      200,
    );

    expect(explained).toContain("O preço novo ainda não chegou à Shopee");
    expect(explained).toContain("continua com o preço antigo");
    expect(explained).not.toContain("Update price failed");
  });
});

describe("shopeeFixedBy", () => {
  it("names the supplier when Shopee asks for the product's CEST", () => {
    expect(shopeeFixedBy("product.error_busi", "Please upload the corresponding CEST of NCM")).toBe(
      "supplier",
    );
  });

  it("names no one for a refusal about the app or the store", () => {
    expect(shopeeFixedBy("error_sign", "Wrong sign.")).toBeNull();
  });
});
