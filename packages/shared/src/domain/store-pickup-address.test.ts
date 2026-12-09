import { describe, expect, it } from "vitest";
import type { AccountAddress } from "./buyer-address.ts";
import { judgeSellingAddress } from "./store-pickup-address.ts";

const supplier = {
  supplierId: "supplier-1",
  zipCode: "01001-000",
  street: "Rua das Flores",
  number: "120",
};

function address(overrides: Partial<AccountAddress>): AccountAddress {
  return {
    zipCode: "01001000",
    street: "R. das Flores",
    number: "120",
    types: ["selling"],
    ...overrides,
  };
}

describe("judgeSellingAddress", () => {
  it("is ready when the selling address is the supplier's", () => {
    const result = judgeSellingAddress([address({})], supplier);

    expect(result).toBe("ready");
  });

  it("is missing when only a non-selling address is the supplier's", () => {
    const result = judgeSellingAddress(
      [address({ types: ["billing"] }), address({ number: "7", types: ["selling"] })],
      supplier,
    );

    expect(result).toBe("missing");
  });

  it("is missing when the account has no selling address", () => {
    const result = judgeSellingAddress([], supplier);

    expect(result).toBe("missing");
  });
});
