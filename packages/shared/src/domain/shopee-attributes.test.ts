import { describe, expect, it } from "vitest";
import {
  currentShopeeRefusal,
  isShopeeAttributeRefusal,
  isShopeeBannedNotice,
  SHOPEE_BANNED_NOTICE,
  isShopeeCategoryRefusal,
  SHOPEE_CATEGORY_GONE_REFUSAL,
  SHOPEE_NO_CATEGORY_REFUSAL,
  mergeShopeeAttributeAnswers,
  shopeeAttributeAnswersSchema,
  shopeeAttributeRefusal,
} from "./shopee-attributes.ts";

describe("shopeeAttributeAnswersSchema", () => {
  it("accepts an option or a typed answer", () => {
    const parsed = shopeeAttributeAnswersSchema.safeParse([
      { attributeId: 41, valueId: 502, text: null },
      { attributeId: 52, valueId: null, text: "Algodão" },
    ]);

    expect(parsed.success).toBe(true);
  });

  it("rejects an answer with both an option and a text", () => {
    const parsed = shopeeAttributeAnswersSchema.safeParse([
      { attributeId: 41, valueId: 502, text: "Não" },
    ]);

    expect(parsed.success).toBe(false);
  });

  it("rejects two answers to the same attribute", () => {
    const parsed = shopeeAttributeAnswersSchema.safeParse([
      { attributeId: 41, valueId: 502, text: null },
      { attributeId: 41, valueId: 501, text: null },
    ]);

    expect(parsed.success).toBe(false);
  });
});

describe("mergeShopeeAttributeAnswers", () => {
  it("replaces the earlier answer to the same attribute and keeps the others", () => {
    const merged = mergeShopeeAttributeAnswers(
      [
        { attributeId: 41, valueId: 502, text: null },
        { attributeId: 52, valueId: null, text: "Algodão" },
      ],
      [{ attributeId: 41, valueId: 501, text: null }],
    );

    expect(merged).toEqual([
      { attributeId: 52, valueId: null, text: "Algodão" },
      { attributeId: 41, valueId: 501, text: null },
    ]);
  });
});

describe("isShopeeAttributeRefusal", () => {
  it("recognises the refusal it builds", () => {
    expect(isShopeeAttributeRefusal(shopeeAttributeRefusal("Material"))).toBe(true);
  });

  it("recognises the refusal older publications got", () => {
    const older = "Preencha o atributo “Material” exigido pela Shopee para este produto.";

    expect(isShopeeAttributeRefusal(older)).toBe(true);
  });

  it.each([null, "A Shopee exige pelo menos uma foto do produto."])(
    "does not take %j for an attribute refusal",
    (reason) => {
      expect(isShopeeAttributeRefusal(reason)).toBe(false);
    },
  );
});

describe("isShopeeCategoryRefusal", () => {
  it("recognises the refusal publishing now saves", () => {
    expect(isShopeeCategoryRefusal(SHOPEE_NO_CATEGORY_REFUSAL)).toBe(true);
  });

  it("recognises the refusal for a picked category Shopee no longer lists", () => {
    expect(isShopeeCategoryRefusal(SHOPEE_CATEGORY_GONE_REFUSAL)).toBe(true);
  });

  it("recognises the refusal publications got before the category could be picked", () => {
    const older = "A Shopee não encontrou uma categoria. Use um título que identifique o produto.";

    expect(isShopeeCategoryRefusal(older)).toBe(true);
  });

  it.each([null, "A Shopee só sugeriu categorias gerais para este produto."])(
    "does not take %j for a missing category",
    (reason) => {
      expect(isShopeeCategoryRefusal(reason)).toBe(false);
    },
  );
});

describe("banned notice", () => {
  const retryNotice =
    "A Shopee bloqueou este anúncio e ele saiu do ar. O motivo está na Central do Vendedor da Shopee. Para vender o produto de novo, clique em Tentar de novo ou remova a publicação.";

  // Shopee refuses this one for a review too, which a retry fixes once the review ends.
  const reviewRefusal =
    "A Shopee bloqueou este anúncio (banido, apagado ou em análise) e não aceita mudanças nele. Resolva na Central do Vendedor da Shopee; o SellBridge volta a atualizar o anúncio sozinho depois.";

  it("shows a banned notice stored before the change with today's delete step", () => {
    const shown = currentShopeeRefusal(retryNotice);

    expect(shown).toBe(SHOPEE_BANNED_NOTICE);
  });

  it("recognizes the stored notice and today's as banned, and other refusals as not", () => {
    expect(isShopeeBannedNotice(retryNotice)).toBe(true);
    expect(isShopeeBannedNotice(SHOPEE_BANNED_NOTICE)).toBe(true);
    expect(isShopeeBannedNotice(SHOPEE_NO_CATEGORY_REFUSAL)).toBe(false);
    expect(isShopeeBannedNotice(reviewRefusal)).toBe(false);
    expect(isShopeeBannedNotice(null)).toBe(false);
  });
});
