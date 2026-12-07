import { logger } from "@sellbridge/shared/logger";
import { isValidGtin } from "@sellbridge/shared/product-csv-attributes";
import { z } from "zod";
import { marketplaceError } from "../errors.ts";
import type { StoreCredentials } from "../types.ts";
import { requestShop, type ShopeeContext } from "./client.ts";

/** How v2.product.get_item_limit says a category treats `gtin_code`; null when it says nothing. */
export type GtinRule = "mandatory" | "flexible" | "optional" | null;

interface LengthRange {
  readonly min: number | null;
  readonly max: number | null;
}

export interface ShopeeItemLimits {
  readonly gtinRule: GtinRule;
  readonly title: LengthRange;
  readonly description: LengthRange;
  readonly imageCount: LengthRange;
  readonly variationOption: LengthRange;
}

const NO_RANGE: LengthRange = { min: null, max: null };
export const NO_ITEM_LIMITS: ShopeeItemLimits = {
  gtinRule: null,
  title: NO_RANGE,
  description: NO_RANGE,
  imageCount: NO_RANGE,
  variationOption: NO_RANGE,
};

/** add_item's error_desc_hash_tag_over_limit: "Count of hash tags is more than 18". */
export const MAX_DESCRIPTION_HASHTAGS = 18;
/** add_item's "Item without GTIN" value. */
export const NO_SHOPEE_GTIN = "00";

const limitNumber = z.number().int().nonnegative().nullish();
const rangeSchema = z.object({ min_limit: limitNumber, max_limit: limitNumber }).nullish();
const gtinLimitSchema = z.object({ gtin_validation_rule: z.string().max(40).nullish() }).nullish();
// The reference lists gtin_limit next to `response`, not inside it: both places are read.
const itemLimitSchema = z.object({
  response: z
    .object({
      item_name_length_limit: rangeSchema,
      item_description_length_limit: rangeSchema,
      item_image_count_limit: rangeSchema,
      tier_variation_option_length_limit: rangeSchema,
      gtin_limit: gtinLimitSchema,
    })
    .nullish(),
  gtin_limit: gtinLimitSchema,
});

function toRange(range: z.output<typeof rangeSchema>): LengthRange {
  return { min: range?.min_limit ?? null, max: range?.max_limit ?? null };
}

function toGtinRule(rule: string | null | undefined): GtinRule {
  const normalized = rule?.trim().toLowerCase();
  if (normalized === "mandatory" || normalized === "flexible" || normalized === "optional") {
    return normalized;
  }

  return null;
}

/**
 * The category's limits from v2.product.get_item_limit. Shopee still checks them on add_item, so
 * an unreadable answer only loses the early check: it is logged and the publication goes on.
 */
export async function readItemLimits(
  context: ShopeeContext,
  store: StoreCredentials,
  categoryId: number,
): Promise<ShopeeItemLimits> {
  try {
    const body = await requestShop(context, {
      accessToken: store.accessToken,
      shopId: store.externalShopId,
      method: "GET",
      path: "/api/v2/product/get_item_limit",
      payload: "top",
      schema: itemLimitSchema,
      query: { category_id: String(categoryId) },
    });
    const limits = body.response;
    return {
      gtinRule: toGtinRule(
        limits?.gtin_limit?.gtin_validation_rule ?? body.gtin_limit?.gtin_validation_rule,
      ),
      title: toRange(limits?.item_name_length_limit),
      description: toRange(limits?.item_description_length_limit),
      imageCount: toRange(limits?.item_image_count_limit),
      variationOption: toRange(limits?.tier_variation_option_length_limit),
    };
  } catch (error) {
    logger.warn("shopee.item_limit_unread", {
      categoryId,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return NO_ITEM_LIMITS;
  }
}

/** The barcode to send: a valid GTIN as it is, anything else as "Item without GTIN". */
export function shopeeGtin(value: string | null | undefined): string {
  const code = value?.trim() ?? "";
  return isValidGtin(code) ? code : NO_SHOPEE_GTIN;
}

function missingGtinError(whose: string) {
  return marketplaceError(
    `A Shopee exige o código de barras (GTIN) nesta categoria. Falta o código ${whose} no cadastro do fornecedor.`,
    { retryable: false, fixedBy: "supplier" },
  );
}

/** The barcode of a plain listing; stops first when the category requires one and it is missing. */
export function listingGtin(rule: GtinRule, value: string | null | undefined): string {
  const gtin = shopeeGtin(value);
  if (rule === "mandatory" && gtin === NO_SHOPEE_GTIN) {
    throw missingGtinError("do produto");
  }

  return gtin;
}

export interface VariationBarcode {
  /** The colour and size as the supplier wrote them, e.g. "Azul / M". */
  readonly label: string;
  readonly gtin: string | null | undefined;
}

/**
 * The barcode of the hidden parent of a listing with variations. Where the category requires one,
 * every variation needs its own and the parent goes out under the first; elsewhere the parent
 * is "Item without GTIN" and each variation carries its own code.
 */
export function parentGtin(rule: GtinRule, variations: readonly VariationBarcode[]): string {
  if (rule !== "mandatory") {
    return NO_SHOPEE_GTIN;
  }

  const missing = variations.find(({ gtin }) => shopeeGtin(gtin) === NO_SHOPEE_GTIN);
  if (missing !== undefined) {
    throw missingGtinError(`da variação ${missing.label}`);
  }

  const first = variations[0];
  if (first === undefined) {
    throw missingGtinError("do produto");
  }

  return shopeeGtin(first.gtin);
}

function tooShort(range: LengthRange, length: number): boolean {
  return range.min !== null && length < range.min;
}

function tooLong(range: LengthRange, length: number): boolean {
  return range.max !== null && range.max > 0 && length > range.max;
}

function checkTitle(range: LengthRange, title: string): void {
  if (tooShort(range, title.length)) {
    throw marketplaceError(
      `O título é curto demais para esta categoria da Shopee: use pelo menos ${range.min} letras (hoje tem ${title.length}).`,
      { retryable: false, fixedBy: "title" },
    );
  }

  if (tooLong(range, title.length)) {
    throw marketplaceError(
      `O título passa do limite desta categoria da Shopee: use até ${range.max} letras (hoje tem ${title.length}).`,
      { retryable: false, fixedBy: "title" },
    );
  }
}

function hashtagCount(text: string): number {
  return text.match(/#[^\s#]+/gu)?.length ?? 0;
}

function checkDescription(range: LengthRange, description: string): void {
  if (tooShort(range, description.length)) {
    throw marketplaceError(
      `A descrição é curta demais para esta categoria da Shopee: escreva pelo menos ${range.min} letras (hoje tem ${description.length}).`,
      { retryable: false },
    );
  }

  if (tooLong(range, description.length)) {
    throw marketplaceError(
      `A descrição passa do limite desta categoria da Shopee: use até ${range.max} letras (hoje tem ${description.length}).`,
      { retryable: false },
    );
  }

  const hashtags = hashtagCount(description);
  if (hashtags > MAX_DESCRIPTION_HASHTAGS) {
    throw marketplaceError(
      `A descrição tem ${hashtags} hashtags (palavras com #); a Shopee aceita até ${MAX_DESCRIPTION_HASHTAGS}. Tire algumas da descrição.`,
      { retryable: false },
    );
  }
}

function checkImageCount(range: LengthRange, imageCount: number): void {
  if (tooShort(range, imageCount)) {
    throw marketplaceError(
      `Esta categoria da Shopee pede pelo menos ${range.min} fotos, e o cadastro do fornecedor tem ${imageCount}.`,
      { retryable: false, fixedBy: "supplier" },
    );
  }
}

function checkVariationOptions(range: LengthRange, options: readonly string[]): void {
  const longOption = options.find((option) => tooLong(range, option.length));
  if (longOption !== undefined) {
    throw marketplaceError(
      `A opção "${longOption}" da grade passa do limite da Shopee: use até ${range.max} letras no cadastro do fornecedor.`,
      { retryable: false, fixedBy: "supplier" },
    );
  }
}

/** Stops a listing that breaks the category's limits before add_item, with what to change. */
export function checkListingLimits(
  limits: ShopeeItemLimits,
  listing: {
    readonly title: string;
    readonly description: string;
    readonly imageCount: number;
    readonly variationOptions: readonly string[];
  },
): void {
  checkTitle(limits.title, listing.title);
  checkDescription(limits.description, listing.description);
  checkImageCount(limits.imageCount, listing.imageCount);
  checkVariationOptions(limits.variationOption, listing.variationOptions);
}
