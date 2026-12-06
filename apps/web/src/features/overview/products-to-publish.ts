import type { SellableCatalogSearch } from "@sellbridge/shared/schemas";

/** How many best sellers the overview suggests; the catalog shows the rest. */
export const PRODUCTS_TO_PUBLISH_LIMIT = 4;

/**
 * The catalog read behind the suggestion: best sellers first, in stock, not yet listed. The page
 * is a little larger than the limit because the server cannot drop products nobody bought yet.
 */
export const PRODUCTS_TO_PUBLISH_SEARCH = {
  sort: "best_sellers",
  inStock: true,
  unpublished: true,
  page: 1,
  pageSize: 6,
} satisfies SellableCatalogSearch;

interface CandidateProduct {
  stock: number;
  published: boolean;
  recentUnitsSold: number;
}

/** Products that already sell on the platform, in stock and not yet listed by this reseller. */
export function productsToPublish<Product extends CandidateProduct>(
  products: readonly Product[],
): Product[] {
  return products
    .filter((product) => product.recentUnitsSold > 0 && product.stock > 0 && !product.published)
    .slice(0, PRODUCTS_TO_PUBLISH_LIMIT);
}
