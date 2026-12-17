/** A catalog combination an ad's size may stand for. */
export interface CatalogVariant {
  readonly id: string;
  readonly color: string | null;
  readonly size: string | null;
}

const SHOPEE_VARIATION_SEPARATOR = " - ";

/** The ad id of a per-size sold id (`item:model`); null for an ad sold without sizes. */
export function adIdOf(externalListingId: string): string | null {
  const separator = externalListingId.indexOf(":");
  if (separator <= 0) {
    return null;
  }
  return externalListingId.slice(0, separator);
}

/**
 * The colour and size part of a sold item's title: Shopee writes it as "item name - Preto,M".
 * Empty when the title carries none.
 */
export function variationOf(title: string): string {
  const separator = title.lastIndexOf(SHOPEE_VARIATION_SEPARATOR);
  if (separator === -1) {
    return "";
  }
  return title.slice(separator + SHOPEE_VARIATION_SEPARATOR.length).trim();
}

function words(text: string): string {
  const plain = text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  return ` ${plain
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "")
    .join(" ")} `;
}

function hasWords(haystack: string, needle: string | null): boolean {
  if (needle === null) {
    return true;
  }
  const wanted = words(needle);
  if (wanted.trim() === "") {
    return false;
  }
  return haystack.includes(wanted);
}

/**
 * The one catalog combination whose colour and size both appear in an ad's variation text
 * ("Preto,M" → the black M). Null when none or more than one fit, so a doubt never picks a product.
 */
export function matchAdVariant(
  variationText: string,
  variants: readonly CatalogVariant[],
): CatalogVariant | null {
  const haystack = words(variationText);
  if (haystack.trim() === "") {
    return null;
  }
  const fitting = variants.filter(
    (variant) =>
      (variant.color !== null || variant.size !== null) &&
      hasWords(haystack, variant.color) &&
      hasWords(haystack, variant.size),
  );
  if (fitting.length !== 1) {
    return null;
  }
  return fitting[0] ?? null;
}
