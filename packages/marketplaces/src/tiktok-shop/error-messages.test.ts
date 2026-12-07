import { describe, expect, it } from "vitest";
import { explainTikTokShopError, tikTokShopFixedBy } from "./error-messages.ts";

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

describe("explainTikTokShopError", () => {
  it("answers an unknown code in plain Portuguese, without the code", () => {
    expect(explainTikTokShopError(99_999_999, 400)).toBe(
      "O TikTok Shop não aceitou. Tente de novo daqui a pouco.",
    );
  });

  it.each([105005, 36009033])(
    "tells the reseller a refusal of SellBridge's access (%i) is on our side",
    (code) => {
      expect(explainTikTokShopError(code, 403)).toBe(
        "Problema do nosso lado com o TikTok Shop, já estamos vendo. Depois é só clicar em Tentar de novo.",
      );
    },
  );

  it("says TikTok Shop did not answer when the refusal has no code", () => {
    expect(explainTikTokShopError(0, 503)).toBe(
      "O TikTok Shop não respondeu. Tente de novo daqui a pouco.",
    );
  });
});
