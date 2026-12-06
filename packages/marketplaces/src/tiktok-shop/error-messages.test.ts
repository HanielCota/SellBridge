import { describe, expect, it } from "vitest";
import { tikTokShopFixedBy } from "./error-messages.ts";

describe("tikTokShopFixedBy", () => {
  it("names the supplier for a missing package weight", () => {
    expect(tikTokShopFixedBy(12052181)).toBe("supplier");
  });

  it("names the title for a title with emojis", () => {
    expect(tikTokShopFixedBy(12052931)).toBe("title");
  });

  it("names no one for a price refusal", () => {
    expect(tikTokShopFixedBy(12052073)).toBeNull();
  });
});
