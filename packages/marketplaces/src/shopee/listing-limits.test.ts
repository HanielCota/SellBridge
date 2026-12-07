import { describe, expect, it } from "vitest";
import { refusalFixedBy } from "../errors.ts";
import {
  checkListingLimits,
  listingGtin,
  MAX_DESCRIPTION_HASHTAGS,
  NO_ITEM_LIMITS,
  parentGtin,
  shopeeGtin,
  type ShopeeItemLimits,
} from "./listing-limits.ts";

const VALID_GTIN = "7891234567895";
const OTHER_GTIN = "96385074";
const LIMITS: ShopeeItemLimits = {
  gtinRule: "flexible",
  title: { min: 10, max: 20 },
  description: { min: 20, max: 60 },
  imageCount: { min: 2, max: 9 },
  variationOption: { min: 1, max: 5 },
};
const LISTING = {
  title: "Mochila azul grande",
  description: "Mochila de viagem com bolsos internos.",
  imageCount: 2,
  variationOptions: ["Azul", "38"],
};

function hashtags(count: number): string {
  return Array.from({ length: count }, (_, index) => `#t${index}`).join(" ");
}

function refusalOf(action: () => void): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }

  throw new Error("expected a refusal");
}

describe("shopeeGtin", () => {
  it.each([
    [VALID_GTIN, VALID_GTIN],
    [` ${OTHER_GTIN} `, OTHER_GTIN],
    ["7891234567890", "00"],
    ["123456789", "00"],
    ["SEM GTIN", "00"],
    ["", "00"],
    [null, "00"],
    [undefined, "00"],
  ])("sends %j as %s", (value, sent) => {
    expect(shopeeGtin(value)).toBe(sent);
  });
});

describe("listingGtin", () => {
  it.each(["flexible", "optional", null] as const)(
    "sends 00 for a product without barcode where the rule is %s",
    (rule) => {
      expect(listingGtin(rule, null)).toBe("00");
    },
  );

  it("refuses a product without a valid barcode where the category requires one", () => {
    const error = refusalOf(() => listingGtin("mandatory", "7891234567890"));

    expect(error).toMatchObject({ message: expect.stringContaining("Falta o código do produto") });
    expect(refusalFixedBy(error)).toBe("supplier");
  });

  it("sends the barcode where the category requires one", () => {
    expect(listingGtin("mandatory", VALID_GTIN)).toBe(VALID_GTIN);
  });
});

describe("parentGtin", () => {
  const variations = [
    { label: "Azul / 38", gtin: VALID_GTIN },
    { label: "Azul / 39", gtin: OTHER_GTIN },
  ];

  it("sends 00 for the parent where the category does not require a barcode", () => {
    expect(parentGtin("flexible", variations)).toBe("00");
  });

  it("uses the first variation's barcode where the category requires one", () => {
    expect(parentGtin("mandatory", variations)).toBe(VALID_GTIN);
  });

  it("names the variation without barcode where the category requires one", () => {
    const missing = [...variations, { label: "Rosa / 38", gtin: null }];

    expect(() => parentGtin("mandatory", missing)).toThrow("da variação Rosa / 38");
  });

  it("refuses a parent with no variations where the category requires a barcode", () => {
    expect(() => parentGtin("mandatory", [])).toThrow("Falta o código do produto");
  });
});

describe("checkListingLimits", () => {
  it("accepts a listing within every limit, including the edges", () => {
    const atEdges = {
      title: "x".repeat(20),
      description: "y".repeat(20),
      imageCount: 2,
      variationOptions: ["12345"],
    };

    expect(() => checkListingLimits(LIMITS, atEdges)).not.toThrow();
  });

  it("accepts anything when Shopee gave no limits", () => {
    const anything = {
      title: "x",
      description: "",
      imageCount: 0,
      variationOptions: ["long option"],
    };

    expect(() => checkListingLimits(NO_ITEM_LIMITS, anything)).not.toThrow();
  });

  it("ignores a maximum of zero", () => {
    const zeroMax = { ...LIMITS, title: { min: null, max: 0 } };

    expect(() => checkListingLimits(zeroMax, LISTING)).not.toThrow();
  });

  it("asks for a longer title, for the reseller to fix", () => {
    const error = refusalOf(() => checkListingLimits(LIMITS, { ...LISTING, title: "Mochila" }));

    expect(error).toMatchObject({
      message: expect.stringContaining("use pelo menos 10 letras (hoje tem 7)"),
    });
    expect(refusalFixedBy(error)).toBe("title");
  });

  it("asks for a shorter title", () => {
    const longTitle = { ...LISTING, title: "x".repeat(21) };

    expect(() => checkListingLimits(LIMITS, longTitle)).toThrow("use até 20 letras (hoje tem 21)");
  });

  it("asks for a longer description", () => {
    const shortDescription = { ...LISTING, description: "Curta" };

    expect(() => checkListingLimits(LIMITS, shortDescription)).toThrow(
      "escreva pelo menos 20 letras (hoje tem 5)",
    );
  });

  it("asks for a shorter description", () => {
    const longDescription = { ...LISTING, description: "y".repeat(61) };

    expect(() => checkListingLimits(LIMITS, longDescription)).toThrow(
      "use até 60 letras (hoje tem 61)",
    );
  });

  it("accepts up to the hashtag limit and refuses one more", () => {
    const wide = { ...LIMITS, description: { min: null, max: null } };
    const atLimit = { ...LISTING, description: hashtags(MAX_DESCRIPTION_HASHTAGS) };
    const overLimit = { ...LISTING, description: hashtags(MAX_DESCRIPTION_HASHTAGS + 1) };

    expect(() => checkListingLimits(wide, atLimit)).not.toThrow();
    expect(() => checkListingLimits(wide, overLimit)).toThrow("tem 19 hashtags");
  });

  it("asks the supplier for more photos", () => {
    const error = refusalOf(() => checkListingLimits(LIMITS, { ...LISTING, imageCount: 1 }));

    expect(error).toMatchObject({ message: expect.stringContaining("pelo menos 2 fotos") });
    expect(refusalFixedBy(error)).toBe("supplier");
  });

  it("names the variation option that is too long", () => {
    const longOption = { ...LISTING, variationOptions: ["Azul", "Azul celeste"] };

    expect(() => checkListingLimits(LIMITS, longOption)).toThrow('A opção "Azul celeste"');
  });
});
