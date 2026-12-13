import { z } from "zod";
import { stateSchema } from "../domain/brazilian-states.ts";
import { listingGroupSchema } from "../domain/listing-grouping.ts";
import { MIN_GROUPING_PRODUCTS } from "../domain/product-grouping.ts";
import { freeText, pageNumberSchema, searchQuery } from "./common.ts";
import { withFallback, optionalParameter } from "./fallback.ts";
import { LISTING_MAX_PRICE_CENTS, listingStoreIdsSchema, MAX_LISTING_STORES } from "./stores.ts";

export const PRODUCT_SORTS = [
  "title",
  "cost_asc",
  "cost_desc",
  "margin_desc",
  "stock_desc",
  "newest",
] as const;
export const productSortSchema = z.enum(PRODUCT_SORTS);
export type ProductSort = z.infer<typeof productSortSchema>;

export const PRODUCT_SORT_LABELS: Record<ProductSort, string> = {
  title: "Nome (A–Z)",
  cost_asc: "Menor custo",
  cost_desc: "Maior custo",
  margin_desc: "Maior margem",
  stock_desc: "Maior estoque",
  newest: "Mais recentes",
};

/**
 * Sorts of the reseller's catalog. "Mais vendidos" ranks by SellBridge's own recent sales, which
 * stay off the public API, so the API keeps `PRODUCT_SORTS`.
 */
export const SELLABLE_PRODUCT_SORTS = ["best_sellers", ...PRODUCT_SORTS] as const;
export const sellableProductSortSchema = z.enum(SELLABLE_PRODUCT_SORTS);
export type SellableProductSort = z.infer<typeof sellableProductSortSchema>;

export const SELLABLE_PRODUCT_SORT_LABELS: Record<SellableProductSort, string> = {
  best_sellers: "Mais vendidos",
  ...PRODUCT_SORT_LABELS,
};

/** The reseller sees the products that sell the most first. */
export const DEFAULT_SELLABLE_PRODUCT_SORT: SellableProductSort = "best_sellers";

/**
 * A cost bound from the URL. `?maxCost=` (or `null`) is no bound: coerced, it read as zero and
 * showed an empty catalog without saying why.
 */
const costBoundParameter = optionalParameter(
  z.preprocess(
    (value) =>
      value === null || (typeof value === "string" && value.trim() === "") ? undefined : value,
    z.coerce.number().int().min(0).max(LISTING_MAX_PRICE_CENTS).optional(),
  ),
);

/** `?inStock=false` means off; coerced, any non-empty text (even "false") read as true. */
const inStockParameter = optionalParameter(z.union([z.boolean(), z.stringbool()]));

/** Search params of the supplier catalog page; money filters are in cents. */
export const catalogSearchSchema = z.object({
  query: optionalParameter(searchQuery()),
  category: optionalParameter(freeText().trim().max(100)),
  minCost: costBoundParameter,
  maxCost: costBoundParameter,
  inStock: inStockParameter,
  sort: withFallback(productSortSchema.default("title"), "title"),
  page: withFallback(pageNumberSchema.default(1), 1),
  pageSize: withFallback(z.coerce.number().int().min(6).max(48).default(12), 12),
});

export type CatalogSearch = z.infer<typeof catalogSearchSchema>;

export const SUPPLIER_SORTS = ["name", "reputation"] as const;
export const supplierSortSchema = z.enum(SUPPLIER_SORTS);
export type SupplierSort = z.infer<typeof supplierSortSchema>;

export const SUPPLIER_SORT_LABELS: Record<SupplierSort, string> = {
  name: "Nome (A–Z)",
  reputation: "Melhor avaliados",
};

export const supplierListSearchSchema = z.object({
  /** A niche or a product the reseller wants to sell. */
  query: optionalParameter(searchQuery()),
  niche: optionalParameter(freeText().trim().max(100)),
  /** Where the supplier is: suppliers sell anywhere, so this only narrows the choice. */
  state: optionalParameter(stateSchema),
  city: optionalParameter(freeText().trim().max(80)),
  sort: withFallback(supplierSortSchema.default("name"), "name"),
});

export type SupplierListSearch = z.infer<typeof supplierListSearchSchema>;

/** Search params of the catalog with every product the tenant can sell, from every supplier. */
export const sellableCatalogSearchSchema = z.object({
  query: optionalParameter(searchQuery()),
  category: optionalParameter(freeText().trim().max(100)),
  /** The store whose suppliers the catalog shows (MVP function 1); the server checks it. */
  store: optionalParameter(z.uuid()),
  /** One of the store's suppliers, to show only its products; the server checks it. */
  supplier: optionalParameter(z.uuid()),
  inStock: optionalParameter(z.coerce.boolean()),
  /** Leaves out products the tenant already listed, so only new ones remain to publish. */
  unpublished: optionalParameter(z.coerce.boolean()),
  sort: withFallback(
    sellableProductSortSchema.default(DEFAULT_SELLABLE_PRODUCT_SORT),
    DEFAULT_SELLABLE_PRODUCT_SORT,
  ),
  page: withFallback(pageNumberSchema.default(1), 1),
  pageSize: withFallback(z.coerce.number().int().min(6).max(48).default(24), 24),
});

export type SellableCatalogSearch = z.infer<typeof sellableCatalogSearchSchema>;

export const MIN_MARKUP_PERCENT = 5;
export const MAX_MARKUP_PERCENT = 300;

/** The profit margin a bulk publication may ask for, as a share of the sale price. */
export const MIN_PROFIT_MARGIN_PERCENT = 5;
export const MAX_PROFIT_MARGIN_PERCENT = 80;

const fixedPriceRuleSchemas = [
  z.object({ kind: z.literal("suggested") }),
  z.object({
    kind: z.literal("markup"),
    percent: z.number().int().min(MIN_MARKUP_PERCENT).max(MAX_MARKUP_PERCENT),
  }),
] as const;

/**
 * How bulk publishing sets each product's price. "margin" is the profit left after every fee,
 * as a share of the price, the same "Margem 30%" one product at a time offers; the price for it
 * depends on the fee schedule, so it is worked out where the schedule is known.
 */
export const priceRuleSchema = z.discriminatedUnion("kind", [
  ...fixedPriceRuleSchemas,
  z.object({
    kind: z.literal("margin"),
    percent: z.number().int().min(MIN_PROFIT_MARGIN_PERCENT).max(MAX_PROFIT_MARGIN_PERCENT),
  }),
]);

export type PriceRule = z.infer<typeof priceRuleSchema>;

/** A rule whose price follows from the product alone, without the marketplace fees. */
export type FixedPriceRule = Exclude<PriceRule, { kind: "margin" }>;

export const MAX_BULK_PUBLISH = 50;

export const bulkPublishSchema = z.object({
  productIds: z.array(z.uuid()).min(1).max(MAX_BULK_PUBLISH),
  storeConnectionIds: listingStoreIdsSchema,
  priceRule: priceRuleSchema,
  /** Per-product rules that replace `priceRule` for the products they name. */
  priceOverrides: z
    .record(z.uuid(), priceRuleSchema)
    .refine(
      (overrides) => Object.keys(overrides).length <= MAX_BULK_PUBLISH,
      `Ajuste o preço de no máximo ${MAX_BULK_PUBLISH} produtos`,
    )
    .optional(),
  /**
   * Products the reseller confirmed as one listing with colour and size choices (decision of
   * 01/12/2026); the rest of the selection is published one listing per product.
   */
  groups: z
    .array(listingGroupSchema)
    .max(Math.floor(MAX_BULK_PUBLISH / MIN_GROUPING_PRODUCTS))
    .optional(),
});

export type BulkPublishInput = z.infer<typeof bulkPublishSchema>;

/** The marketplace jobs of one bulk publication: every product on every chosen store. */
/** The model cards the reseller picked, whose colours and sizes the publish screen loads. */
export const catalogModelMembersSchema = z.object({
  modelIds: z.array(z.uuid()).min(1).max(MAX_BULK_PUBLISH),
});

/** The loose colours and sizes behind the cards that join them, by product. */
export const catalogLooseGroupMembersSchema = z.object({
  productIds: z.array(z.uuid()).min(1).max(MAX_BULK_PUBLISH),
});

export const bulkPublishProgressSchema = z.object({
  targetIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_BULK_PUBLISH * MAX_LISTING_STORES),
});

/**
 * Price for a product under a rule. Markup prices end in ,90 (R$ 47,90), the usual retail
 * look, and never fall to or below the cost.
 */
export function priceForRule(
  product: { costCents: number; suggestedPriceCents: number },
  rule: FixedPriceRule,
): number {
  if (rule.kind === "suggested") {
    return Math.max(product.suggestedPriceCents, product.costCents + 100);
  }
  // Integers only: cost × (1 + percent/100) in float lands a hair above an exact ,90 price
  // (200 × 2.45 = 490.00000000000006) and the ceiling then adds a whole real.
  const markedUpTimesHundred = product.costCents * (100 + rule.percent);
  const endingInNinety = Math.ceil((markedUpTimesHundred + 1_000) / 10_000) * 100 - 10;
  return Math.max(endingInNinety, product.costCents + 100);
}

/** The markup a product gets as its suggested price when the supplier leaves it out. */
export const DEFAULT_SUGGESTED_MARKUP_PERCENT = 50;

/**
 * The suggested price of a product the supplier left without one: the cost plus 50%, ending in
 * ,90, within what a listing may charge. Cents in, cents out.
 */
export function defaultSuggestedPriceCents(costCents: number): number {
  const price = priceForRule(
    { costCents, suggestedPriceCents: 0 },
    { kind: "markup", percent: DEFAULT_SUGGESTED_MARKUP_PERCENT },
  );
  return Math.min(LISTING_MAX_PRICE_CENTS, price);
}
