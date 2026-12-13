import type { SellableCatalogProduct } from "@sellbridge/database/repositories";

export interface OptionStockRow {
  productId: string;
  /** "Bege · M", or the product's own title when it has no colour or size. */
  label: string;
  stock: number;
}

/** Each colour and size of a card with the stock the supplier has of it. */
export function optionStockRows(members: readonly SellableCatalogProduct[]): OptionStockRow[] {
  return members.map((member) => {
    const parts = [member.color, member.size].flatMap((part) =>
      part === null || part.trim() === "" ? [] : [part.trim()],
    );
    return {
      productId: member.id,
      label: parts.length === 0 ? member.title : parts.join(" · "),
      stock: Math.max(member.stock, 0),
    };
  });
}

/** The card's photos, its own first, each once. */
export function sheetPhotos(product: SellableCatalogProduct): string[] {
  const all = [product.imageUrl, ...product.imageUrls, ...(product.model?.imageUrls ?? [])];
  return [...new Set(all.flatMap((url) => (url === null || url.trim() === "" ? [] : [url])))];
}
