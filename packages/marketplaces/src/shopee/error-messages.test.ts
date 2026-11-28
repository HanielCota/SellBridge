import { describe, expect, it } from "vitest";
import { explainShopeeError } from "./error-messages.ts";

describe("explainShopeeError", () => {
  it("closes the quote right after Shopee's last word when its text is cut at a space", () => {
    const message = `${"a".repeat(159)} rest of Shopee's text`;

    const explained = explainShopeeError("product.error_other", message, 400);

    expect(explained).toBe(
      `A Shopee recusou a operação e disse: "${"a".repeat(159)}" (código product.error_other). Fale com o suporte do SellBridge informando esse código.`,
    );
  });
});
