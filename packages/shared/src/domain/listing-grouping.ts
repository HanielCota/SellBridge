import { z } from "zod";
import { fitListingTitle, listingTitleSchema } from "../schemas/stores.ts";
import { MAX_GRID_COMBINATIONS } from "./product-grid.ts";
import {
  MIN_GROUPING_PRODUCTS,
  optionNameSchema,
  optionProblems,
  suggestGroupings,
  type GroupingCandidate,
  type GroupingProblems,
  type SuggestedProduct,
} from "./product-grouping.ts";
import { stripAccents } from "./text.ts";

/**
 * One listing from products a reseller selected together (decision of 01/12/2026): the sizes
 * and colours a supplier registered as separate products become one Shopee item with colour and
 * size choices, and one Mercado Livre family.
 */
export const MAX_LISTING_GROUP_PRODUCTS = MAX_GRID_COMBINATIONS;
/** Shopee refuses an item with more options than this in one variation (error_tier_opt_too_many). */
export const MAX_SHOPEE_OPTIONS_PER_VARIATION = 20;

/** A catalog product the reseller selected, outside any supplier grid. */
export interface SelectedProduct extends GroupingCandidate {
  readonly supplierId: string;
}

export interface ListingGroupSuggestion<Product extends SelectedProduct> {
  /** Stable while the products stay the same: the screen keys its cards with it. */
  readonly key: string;
  readonly title: string;
  /** The most complete product: the listing's description, photos and attributes come from it. */
  readonly mainProductId: string;
  readonly products: readonly SuggestedProduct<Product>[];
}

export interface ListingGroupsPlan<Product extends SelectedProduct> {
  readonly groups: readonly ListingGroupSuggestion<Product>[];
  /** Products that match no other selected product: each one is published alone, as before. */
  readonly singles: readonly Product[];
}

function bySupplier<Product extends SelectedProduct>(
  selected: readonly Product[],
): Map<string, Product[]> {
  const groups = new Map<string, Product[]>();
  for (const product of selected) {
    const group = groups.get(product.supplierId);
    if (group === undefined) {
      groups.set(product.supplierId, [product]);
      continue;
    }
    group.push(product);
  }
  return groups;
}

/**
 * Splits a reseller's selection into the listings it becomes: products of one supplier with the
 * same name before the colour and size, in the same category, are suggested as one listing; the
 * rest are published alone. Read-only: the reseller confirms each group before publishing.
 */
export function planListingGroups<Product extends SelectedProduct>(
  selected: readonly Product[],
): ListingGroupsPlan<Product> {
  const groups = [...bySupplier(selected).values()].flatMap((products) =>
    suggestGroupings(products, { sameSkuStart: false }),
  );
  const grouped = new Set(
    groups.flatMap((group) => group.products.map(({ product }) => product.id)),
  );
  return {
    groups: groups.map((group) => ({
      key: group.key,
      title: fitListingTitle(group.modelTitle),
      mainProductId: group.mainProductId,
      products: group.products,
    })),
    singles: selected.filter((product) => !grouped.has(product.id)),
  };
}

/** A product of a group as the reseller confirms it. */
export interface ListingGroupProduct {
  readonly productId: string;
  readonly sku: string;
  readonly supplierId: string;
  readonly categoryId: string | null;
  readonly color: string | null;
  readonly size: string | null;
}

function distinctCount(values: readonly (string | null)[]): number {
  const names = values.flatMap((value) =>
    value === null ? [] : [stripAccents(value).trim().toLowerCase()],
  );
  return new Set(names).size;
}

function optionCountProblems(products: readonly ListingGroupProduct[]): string[] {
  const colors = distinctCount(products.map((product) => product.color));
  const sizes = distinctCount(products.map((product) => product.size));
  const limit = MAX_SHOPEE_OPTIONS_PER_VARIATION;
  return [
    ...(colors > limit
      ? [
          `A Shopee aceita até ${limit} cores num anúncio (marcadas: ${colors}). Separe em dois anúncios.`,
        ]
      : []),
    ...(sizes > limit
      ? [
          `A Shopee aceita até ${limit} tamanhos num anúncio (marcados: ${sizes}). Separe em dois anúncios.`,
        ]
      : []),
  ];
}

function titleProblems(title: string): string[] {
  const result = listingTitleSchema.safeParse(title);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

function generalProblems(input: {
  title: string;
  mainProductId: string;
  products: readonly ListingGroupProduct[];
}): string[] {
  const { products } = input;
  const count = products.length;
  return [
    ...titleProblems(input.title),
    ...(count < MIN_GROUPING_PRODUCTS
      ? [`Deixe pelo menos ${MIN_GROUPING_PRODUCTS} produtos no anúncio`]
      : []),
    ...(count > MAX_LISTING_GROUP_PRODUCTS
      ? [`Um anúncio junta até ${MAX_LISTING_GROUP_PRODUCTS} produtos (marcados: ${count})`]
      : []),
    ...(products.some((product) => product.productId === input.mainProductId)
      ? []
      : ["Escolha o produto principal entre os do anúncio"]),
    ...(new Set(products.map((product) => product.supplierId)).size > 1
      ? ["Junte só produtos do mesmo fornecedor: cada fornecedor envia os próprios produtos"]
      : []),
    ...(new Set(products.map((product) => product.categoryId)).size > 1
      ? ["Os produtos estão em categorias diferentes: publique cada um no próprio anúncio"]
      : []),
    ...optionCountProblems(products),
  ];
}

/**
 * Everything that stops these products from going out as one listing, in words the reseller
 * acts on: the title, how many products, one supplier and one category, and each product's
 * colour and size (missing where the others have one, or repeated).
 */
export function listingGroupProblems(input: {
  title: string;
  mainProductId: string;
  products: readonly ListingGroupProduct[];
}): GroupingProblems {
  return { general: generalProblems(input), byProduct: optionProblems(input.products, "reseller") };
}

/** What the reseller confirms for one grouped listing. */
export const listingGroupSchema = z.object({
  title: listingTitleSchema,
  mainProductId: z.uuid(),
  products: z
    .array(z.object({ productId: z.uuid(), color: optionNameSchema, size: optionNameSchema }))
    .min(MIN_GROUPING_PRODUCTS, `Deixe pelo menos ${MIN_GROUPING_PRODUCTS} produtos no anúncio`)
    .max(MAX_LISTING_GROUP_PRODUCTS, `Um anúncio junta até ${MAX_LISTING_GROUP_PRODUCTS} produtos`),
});
export type ListingGroupInput = z.infer<typeof listingGroupSchema>;

/** A product of a bulk publication with the chosen stores it goes to. */
export interface ProductDestinations {
  readonly storeConnectionIds: readonly string[];
}

function groupSlots(
  products: readonly ProductDestinations[],
  isShopee: (storeConnectionId: string) => boolean,
): number {
  const perStore = new Map<string, number>();
  for (const product of products) {
    for (const storeId of product.storeConnectionIds) {
      perStore.set(storeId, (perStore.get(storeId) ?? 0) + 1);
    }
  }
  let slots = 0;
  for (const [storeId, count] of perStore) {
    slots += isShopee(storeId) ? 1 : count;
  }
  return slots;
}

/**
 * Plan slots a bulk publication takes: one per product and store, except that a group takes one
 * on each Shopee store (one item with colour and size choices). Mercado Livre counts each size
 * (decision of 23/11/2026).
 */
export function bulkListingSlots(input: {
  singles: readonly ProductDestinations[];
  groups: readonly (readonly ProductDestinations[])[];
  isShopee: (storeConnectionId: string) => boolean;
}): number {
  const singles = input.singles.reduce(
    (total, product) => total + product.storeConnectionIds.length,
    0,
  );
  return input.groups.reduce((total, group) => total + groupSlots(group, input.isShopee), singles);
}
