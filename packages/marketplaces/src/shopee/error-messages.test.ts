import { describe, expect, it } from "vitest";
import {
  explainShopeeError,
  SHOPEE_FINAL_UNKNOWN_REFUSAL,
  SHOPEE_ITEM_BLOCKED_MESSAGE,
  SHOPEE_ITEM_STILL_BEING_CREATED_MESSAGE,
  shopeeFixedBy,
} from "./error-messages.ts";

const DUPLICATE_LISTING =
  "This product duplicates another in your shop. Please modify it or remove the duplicate.";

describe("a listing Shopee calls a duplicate of another in the shop", () => {
  it("tells the reseller to remove the repeated listing or change the title", () => {
    const explained = explainShopeeError("product.error_busi", DUPLICATE_LISTING, 200, false);

    expect(explained).toContain("já tem um anúncio igual a este");
    expect(explained).not.toContain("duplicates");
  });

  it("offers the title fix to the reseller", () => {
    expect(shopeeFixedBy("product.error_busi", DUPLICATE_LISTING)).toBe("title");
  });
});

describe("explainShopeeError", () => {
  it("answers a passing unknown refusal in plain Portuguese, asking to try again later", () => {
    const explained = explainShopeeError("error_system_busy", "System busy.", 400, true);

    expect(explained).toBe("A Shopee não aceitou. Tente de novo daqui a pouco.");
  });

  it("never asks to try again later for a final unknown refusal", () => {
    const explained = explainShopeeError(
      "product.error_param_item_status",
      "Item status error.",
      400,
      false,
    );

    expect(explained).toBe(SHOPEE_FINAL_UNKNOWN_REFUSAL);
    expect(explained).not.toContain("daqui a pouco");
    expect(explained).not.toContain("Item status error");
  });

  it("sends a missing measure unit to the supplier's fiscal data", () => {
    const message = "MEASURE_UNIT is mandatory, please check.";

    const explained = explainShopeeError("product.error_busi", message, 200, false);

    expect(explained).toBe(
      "Falta a unidade de medida do produto nos dados fiscais do cadastro do fornecedor.",
    );
    expect(shopeeFixedBy("product.error_busi", message)).toBe("supplier");
  });

  it("says Shopee did not answer when it fails on its side", () => {
    const explained = explainShopeeError(
      "error_server",
      "Internal error, please try later.",
      500,
      false,
    );

    expect(explained).toBe("A Shopee não respondeu. Tente de novo daqui a pouco.");
  });

  it("says Shopee did not answer when the refusal has no error name", () => {
    expect(explainShopeeError("", "", 502, false)).toBe(
      "A Shopee não respondeu. Tente de novo daqui a pouco.",
    );
  });

  it("tells the reseller nothing is wrong with the shop when SellBridge's access is refused", () => {
    const explained = explainShopeeError(
      "error_partner_key_expired",
      "Partner key expired.",
      403,
      false,
    );

    expect(explained).toBe(
      "Problema do nosso lado com a Shopee, já estamos vendo. Depois é só clicar em Tentar de novo.",
    );
  });

  it("asks the reseller to finish the Shopee seller registration", () => {
    const explained = explainShopeeError(
      "common.error_kyc_auth",
      "No permission seller registration",
      403,
      false,
    );

    expect(explained).toBe(
      "Falta terminar seu cadastro de vendedor na Shopee. Termine na Central do Vendedor e conecte a loja de novo.",
    );
  });

  it("tells the reseller Shopee is still creating the item", () => {
    const explained = explainShopeeError(
      "product.error_busi",
      "The item is still being created. Please wait 5 seconds before creating variation.",
      200,
      false,
    );

    expect(explained).toBe(SHOPEE_ITEM_STILL_BEING_CREATED_MESSAGE);
  });

  it("recognizes a registration refusal reported as a product error", () => {
    const message =
      "The shop cannot create product because the shop is BR local shop and KYC not pass.";
    expect(explainShopeeError("product.error_buis", message, 200, false)).toContain(
      "Falta terminar seu cadastro de vendedor",
    );
  });

  it("points to the category attributes when Shopee rejects their values", () => {
    const message =
      "Your attribute info is invalid. Please fill in the category related attributes with correct attribute value";
    expect(explainShopeeError("product.error_busi", message, 200, false)).toContain(
      "ficha técnica",
    );
  });

  it("explains a gateway failure returned inside a successful HTTP response", () => {
    expect(explainShopeeError("error_bad_gateway", "", 200, false)).toContain(
      "A Shopee não respondeu",
    );
  });

  it("tells the reseller to fix an item Shopee blocked in the Seller Centre", () => {
    const message =
      "All the fields cannot be updated because the product 22912345678 status is abnormal";

    const explained = explainShopeeError("product.error_busi", message, 200, false);

    expect(explained).toBe(SHOPEE_ITEM_BLOCKED_MESSAGE);
  });

  it("explains a known error the same way when Shopee puts the module in front of its name", () => {
    const message = "The total API call number made by your APP has reached the daily limit";

    const explained = explainShopeeError("common.error_limit", message, 200, false);

    expect(explained).toBe(explainShopeeError("error_limit", message, 200, false));
    expect(explained).toBe(
      "A Shopee atingiu o limite de chamadas do dia. Tentaremos de novo mais tarde.",
    );
  });

  it("tells the reseller the new price has not reached Shopee yet and will be sent again", () => {
    const explained = explainShopeeError(
      "product.error_update_price_fail",
      "Update price failed, please try later.",
      200,
      false,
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
