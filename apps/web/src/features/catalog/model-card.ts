import type {
  CatalogLooseGroupSummary,
  SellableCatalogProduct,
} from "@sellbridge/database/repositories";
import { readGroupedTitle } from "@sellbridge/shared/product-grouping";
import { pluralize } from "@/components/catalog/bulk-publish-parts";

/** What one catalogue card shows: the product itself, or the whole model it stands for. */
export interface CardView {
  title: string;
  stock: number;
  imageUrl: string | null;
  /** "3 cores · 4 tamanhos" on a model card; null on a single product. */
  options: string | null;
  /** The model's colours cost differently, so its price starts at the card's one. */
  pricesVary: boolean;
  /** "Bege, Preto, Rosê e mais 2": the colours she can pick, before opening the card. */
  colorNames: string | null;
}

const SHOWN_COLOR_NAMES = 3;

function colorNamesWords(names: readonly string[]): string | null {
  if (names.length === 0) {
    return null;
  }
  const shown = names.slice(0, SHOWN_COLOR_NAMES).join(", ");
  const rest = names.length - SHOWN_COLOR_NAMES;
  return rest > 0 ? `${shown} e mais ${rest}` : shown;
}

interface OptionCounts {
  options: number;
  colors: number;
  sizes: number;
}

function optionsWords(model: OptionCounts): string {
  const parts = [
    model.colors > 0 ? pluralize(model.colors, "cor", "cores") : null,
    model.sizes > 0 ? pluralize(model.sizes, "tamanho", "tamanhos") : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? pluralize(model.options, "opção", "opções") : parts.join(" · ");
}

function distinctCount(names: readonly (string | null)[]): number {
  const keys = names.flatMap((name) => (name === null ? [] : [name.trim().toLowerCase()]));
  return new Set(keys).size;
}

/** The colours and sizes the members' names spell ("BOLSA DE MAO - BEGE" is the colour Bege). */
function looseOptionCounts(group: CatalogLooseGroupSummary): OptionCounts {
  const read = group.titles.map((title) => readGroupedTitle(title));
  return {
    options: group.productIds.length,
    colors: distinctCount(read.map((title) => title?.color ?? null)),
    sizes: distinctCount(read.map((title) => title?.size ?? null)),
  };
}

/** The colours the members' names spell, each once, in the order the names come. */
function looseColorNames(group: CatalogLooseGroupSummary): string[] {
  const byKey = new Map<string, string>();
  for (const title of group.titles) {
    const color = readGroupedTitle(title)?.color?.trim() ?? null;
    if (color !== null && !byKey.has(color.toLowerCase())) {
      byKey.set(color.toLowerCase(), color);
    }
  }
  return [...byKey.values()];
}

function looseGroupView(
  product: SellableCatalogProduct,
  group: CatalogLooseGroupSummary,
): CardView {
  return {
    title: readGroupedTitle(product.title)?.baseName ?? product.title,
    stock: group.stock,
    imageUrl: product.imageUrl,
    options: optionsWords(looseOptionCounts(group)),
    pricesVary: group.minCostCents !== group.maxCostCents,
    colorNames: colorNamesWords(looseColorNames(group)),
  };
}

export function cardView(product: SellableCatalogProduct): CardView {
  const ownImage = product.imageUrl;
  if (product.model === null && product.looseGroup != null) {
    return looseGroupView(product, product.looseGroup);
  }
  if (product.model === null) {
    return {
      title: product.title,
      stock: product.stock,
      imageUrl: ownImage,
      options: null,
      pricesVary: false,
      colorNames: null,
    };
  }
  return {
    title: product.model.title,
    stock: product.model.stock,
    imageUrl: ownImage ?? product.model.imageUrls.at(0) ?? null,
    options: optionsWords(product.model),
    pricesVary: product.model.minCostCents !== product.model.maxCostCents,
    colorNames: colorNamesWords(product.model.colorNames),
  };
}

/**
 * The publish window's heading when every chosen product is one colour or size of the same model:
 * she clicked one card, so the window names that model and the one listing it becomes. Null when
 * the choice mixes products, which keeps the "Publicar 3 produtos" heading.
 */
export function singleModelHeading(
  products: SellableCatalogProduct[],
): { title: string; summary: string } | null {
  const model = products.at(0)?.model ?? null;
  if (model === null) {
    return null;
  }
  const otherProduct = products.some((product) => product.model?.id !== model.id);
  if (otherProduct || products.length < 2) {
    return null;
  }
  return { title: `Publicar ${model.title}`, summary: `1 anúncio com ${optionsWords(model)}` };
}
