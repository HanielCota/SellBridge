export const MAX_LINK_BATCH_SIZE = 50;
export const MAX_LINK_SEARCH_PAGE = 50;

/** A catalog product as the link picker shows it, with the grid it belongs to. */
export interface LinkProduct {
  id: string;
  sku: string;
  title: string;
  supplierName: string;
  imageUrl: string | null;
  stock: number;
  costCents: number;
  modelId: string | null;
  modelTitle: string | null;
  color: string | null;
  size: string | null;
}

export interface LinkModelGroup {
  key: string;
  title: string;
  supplierName: string;
  products: LinkProduct[];
}

/** Products of one grid share a card; a product outside a grid has a card of its own. */
export function linkGroupKey(product: LinkProduct): string {
  return product.modelId ?? `product:${product.id}`;
}

/** The link picker's cards: one per grid, in the order the search returned them. */
export function productsByModel(products: readonly LinkProduct[]): LinkModelGroup[] {
  const groups = new Map<string, LinkModelGroup>();
  for (const product of products) {
    const key = linkGroupKey(product);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, {
        key,
        title: product.modelTitle ?? product.title,
        supplierName: product.supplierName,
        products: [product],
      });
      continue;
    }
    group.products.push(product);
  }
  return [...groups.values()].map((group) => ({
    ...group,
    products: group.products.toSorted(byColourThenSize),
  }));
}

// Clothing sizes read from small to large, not in alphabetical order (G before M before P).
const SIZE_ORDER = ["PP", "P", "M", "G", "GG", "XG", "XGG", "EG", "EGG"];

function sizeRank(size: string | null): number {
  const rank = SIZE_ORDER.indexOf((size ?? "").trim().toUpperCase());
  return rank === -1 ? SIZE_ORDER.length : rank;
}

function byColourThenSize(first: LinkProduct, second: LinkProduct): number {
  const colour = (first.color ?? "").localeCompare(second.color ?? "", "pt-BR");
  if (colour !== 0) {
    return colour;
  }
  const rank = sizeRank(first.size) - sizeRank(second.size);
  if (rank !== 0) {
    return rank;
  }
  return (first.size ?? "").localeCompare(second.size ?? "", "pt-BR", { numeric: true });
}

/** What a choice button says: the colour and size, or the product name outside a grid. */
export function variantLabel(product: LinkProduct): string {
  const parts = [product.color, product.size].filter(
    (part): part is string => part !== null && part.trim() !== "",
  );
  if (parts.length === 0) {
    return product.title;
  }
  return parts.join(" · ");
}

const VARIATION_SEPARATOR = " - ";

/** How the screen names a sold item: the colour and size Shopee appended, or its place in the sale. */
export function soldItemLabel(title: string, index: number): string {
  const separator = title.lastIndexOf(VARIATION_SEPARATOR);
  const variation =
    separator === -1 ? "" : title.slice(separator + VARIATION_SEPARATOR.length).trim();
  if (variation === "") {
    return `Item ${index + 1}`;
  }
  return variation.replaceAll(",", " · ");
}
