import { stripAccents } from "@sellbridge/shared/text";
import type { ShopeeCategory } from "./category-match.ts";

/** A category the reseller can pick, with its names from the top of the tree down to it. */
export interface ShopeeCategoryOption {
  readonly categoryId: number;
  readonly path: readonly string[];
}

/** A list the reseller can read through on a phone; a narrower search finds the rest. */
export const MAX_CATEGORY_OPTIONS = 30;
/** Guards the walk up the tree against a parent loop in Shopee data. */
const MAX_DEPTH = 10;

function searchable(text: string): string {
  return stripAccents(text).toLowerCase();
}

/** Lowercase words without accents; a plural "s" goes, so "vestidos" finds "Vestido". */
function searchWords(text: string): string[] {
  return searchable(text)
    .split(/[^a-z0-9]+/u)
    .filter((word) => word !== "")
    .map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word));
}

function pathOf(byId: ReadonlyMap<number, ShopeeCategory>, leaf: ShopeeCategory): string[] {
  const names: string[] = [];
  let current: ShopeeCategory | undefined = leaf;
  while (current !== undefined && names.length < MAX_DEPTH) {
    if (current.name !== null) {
      names.push(current.name);
    }
    current = current.parentCategoryId === null ? undefined : byId.get(current.parentCategoryId);
  }
  return names.toReversed();
}

interface Ranked {
  readonly option: ShopeeCategoryOption;
  /** 0 when the category's own name has every word, 1 when only its path has them. */
  readonly rank: number;
}

function rankLeaf(option: ShopeeCategoryOption, words: readonly string[]): Ranked | null {
  const own = searchable(option.path.at(-1) ?? "");
  const whole = searchable(option.path.join(" "));
  if (words.some((word) => !whole.includes(word))) {
    return null;
  }
  return { option, rank: words.every((word) => own.includes(word)) ? 0 : 1 };
}

/**
 * The leaf categories (the only ones Shopee takes a listing in) whose path has every word typed,
 * those named by the words first, then the shorter paths. Empty when nothing was typed.
 */
export function searchLeafCategories(
  categories: readonly ShopeeCategory[],
  text: string,
): ShopeeCategoryOption[] {
  const words = searchWords(text);
  if (words.length === 0) {
    return [];
  }
  const byId = new Map(categories.map((category) => [category.categoryId, category]));
  const found: Ranked[] = [];
  for (const category of categories) {
    if (category.hasChildren || category.name === null) {
      continue;
    }
    const ranked = rankLeaf(
      { categoryId: category.categoryId, path: pathOf(byId, category) },
      words,
    );
    if (ranked !== null) {
      found.push(ranked);
    }
  }
  return found
    .toSorted(
      (first, second) =>
        first.rank - second.rank ||
        first.option.path.length - second.option.path.length ||
        first.option.path.join(" ").localeCompare(second.option.path.join(" "), "pt-BR"),
    )
    .slice(0, MAX_CATEGORY_OPTIONS)
    .map((ranked) => ranked.option);
}
