import { describe, expect, it } from "vitest";
import { failureText } from "./connection-failures";

const SEEN = { count: 1, lastSeenAt: new Date("2026-12-07T15:00:00Z") };

describe("failureText for the team", () => {
  it("keeps Shopee's words and error name next to the plain explanation", () => {
    const group = {
      ...SEEN,
      code: "product.error_param_item_status",
      message: "Item status error.",
    };

    expect(failureText("shopee", group)).toBe(
      'A Shopee não aceitou. Tente de novo daqui a pouco. A Shopee disse: "Item status error." (código product.error_param_item_status).',
    );
  });

  it("keeps Shopee's words even when the seller reads a translated explanation", () => {
    const group = { ...SEEN, code: "error_kyc_auth", message: "No permission seller registration" };

    expect(failureText("shopee", group)).toContain(
      'A Shopee disse: "No permission seller registration" (código error_kyc_auth).',
    );
  });

  it("gives the error name alone when Shopee sent no words", () => {
    const group = { ...SEEN, code: "error_param", message: " " };

    expect(failureText("shopee", group)).toBe(
      "A Shopee não aceitou. Tente de novo daqui a pouco. Código da Shopee: error_param.",
    );
  });
});
