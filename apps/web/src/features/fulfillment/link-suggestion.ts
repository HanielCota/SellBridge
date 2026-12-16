import { matchAdVariant, variationOf } from "@sellbridge/database/repositories";
import { type LinkProduct, productsByModel } from "./link-products";

/** The ad's name without the colour and size Shopee appends ("Kit Camiseta - Preto,M"). */
export function adNameOf(title: string): string {
  const variation = variationOf(title);
  if (variation === "") {
    return title.trim();
  }
  return title
    .slice(0, title.length - variation.length)
    .replace(/\s-\s*$/, "")
    .trim();
}

function comparableName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function matchInModel(variation: string, products: readonly LinkProduct[]): LinkProduct | null {
  const variant = matchAdVariant(variation, products);
  if (variant === null) {
    return null;
  }
  return products.find((product) => product.id === variant.id) ?? null;
}

/**
 * The catalog product a sold item most likely is, among the search results for its ad name: the
 * one combination of a single grid that fits the sold colour and size, or the only result when the
 * ad has no variation. Null on any doubt, so the reseller always confirms what the screen proposes.
 */
export function suggestedProduct(
  itemTitle: string,
  candidates: readonly LinkProduct[],
): LinkProduct | null {
  const variation = variationOf(itemTitle);
  if (variation === "") {
    return candidates.length === 1 ? (candidates[0] ?? null) : null;
  }
  const matches = productsByModel(candidates)
    .map((group) => matchInModel(variation, group.products))
    .filter((product) => product !== null);
  if (matches.length <= 1) {
    return matches[0] ?? null;
  }
  // Several grids fit the colour and size: the one named exactly like the ad wins, if only one is.
  const adName = comparableName(adNameOf(itemTitle));
  const named = matches.filter(
    (product) => comparableName(product.modelTitle ?? product.title) === adName,
  );
  return named.length === 1 ? (named[0] ?? null) : null;
}
