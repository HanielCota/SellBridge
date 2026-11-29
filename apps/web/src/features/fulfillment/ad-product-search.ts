/** Two words find the product even when the reseller's ad title says more than the catalog's. */
const SEARCH_WORDS = 2;

/**
 * The search the product picker starts with: the first words of the ad title, since the catalog
 * search wants every typed word in the product title.
 */
export function adProductSearch(adTitle: string): string {
  return adTitle
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, SEARCH_WORDS)
    .join(" ");
}
