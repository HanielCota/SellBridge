import { describe, expect, it } from "vitest";
import { bareShopeeErrorName, shopeeErrorCauses } from "./error-name.ts";

describe("bareShopeeErrorName", () => {
  it.each([
    ["product.error_server", "error_server"],
    ["common.error_rate_limit", "error_rate_limit"],
    ["logistics.package_already_shipped", "package_already_shipped"],
  ])("takes the module off %s", (sent, bare) => {
    expect(bareShopeeErrorName(sent)).toBe(bare);
  });

  it("leaves a name that came without a module as it is", () => {
    expect(bareShopeeErrorName("error_server")).toBe("error_server");
  });

  it("keeps error.param whole, since it is one name and not a module with a name", () => {
    expect(bareShopeeErrorName("error.param")).toBe("error.param");
  });
});

describe("shopeeErrorCauses", () => {
  it("gives the name as sent first, then the one without the module", () => {
    expect(shopeeErrorCauses("product.error_busi")).toEqual(["product.error_busi", "error_busi"]);
  });

  it("gives a name without a module once", () => {
    expect(shopeeErrorCauses("error_busi")).toEqual(["error_busi"]);
  });

  it("gives no cause when Shopee named no error", () => {
    expect(shopeeErrorCauses("")).toEqual([]);
  });
});
