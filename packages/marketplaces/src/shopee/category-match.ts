import { stripAccents } from "@sellbridge/shared/text";

export interface ShopeeCategory {
  readonly categoryId: number;
  readonly parentCategoryId: number | null;
  readonly hasChildren: boolean;
  /** The pt-br name, or the original one when Shopee has no translation. */
  readonly name: string | null;
}

export type LeafChoice =
  | { readonly kind: "leaf"; readonly categoryId: number }
  /** No single subcategory matched the title; these are the names the reseller can pick from. */
  | { readonly kind: "ambiguous"; readonly options: readonly string[] };

const SHORTEST_WORD = 3;
const MAX_OPTIONS = 6;
const LINKING_WORDS = new Set([
  "com",
  "para",
  "sem",
  "das",
  "dos",
  "uma",
  "por",
  "outros",
  "outras",
]);

/** Lowercase words without accents or a plural "s", so "Bolsas" matches "bolsa". */
function significantWords(text: string): Set<string> {
  const words = stripAccents(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word.length >= SHORTEST_WORD && !LINKING_WORDS.has(word))
    .map((word) => (word.length > SHORTEST_WORD && word.endsWith("s") ? word.slice(0, -1) : word));
  return new Set(words);
}

function childrenByParent(tree: readonly ShopeeCategory[]): Map<number, ShopeeCategory[]> {
  const children = new Map<number, ShopeeCategory[]>();
  for (const category of tree) {
    if (category.parentCategoryId === null) {
      continue;
    }
    const siblings = children.get(category.parentCategoryId) ?? [];
    siblings.push(category);
    children.set(category.parentCategoryId, siblings);
  }
  return children;
}

/** Every leaf below the given parents, each once, in tree order. */
function leavesBelow(tree: readonly ShopeeCategory[], parentIds: readonly number[]) {
  const children = childrenByParent(tree);
  const leaves = new Map<number, ShopeeCategory>();
  const pending = [...parentIds];
  const visited = new Set<number>();
  for (let parentId = pending.shift(); parentId !== undefined; parentId = pending.shift()) {
    if (visited.has(parentId)) {
      continue;
    }
    visited.add(parentId);
    for (const child of children.get(parentId) ?? []) {
      if (child.hasChildren) {
        pending.push(child.categoryId);
        continue;
      }
      leaves.set(child.categoryId, child);
    }
  }
  return [...leaves.values()];
}

function sharedWords(title: ReadonlySet<string>, name: string | null): number {
  if (name === null) {
    return 0;
  }
  return [...significantWords(name)].filter((word) => title.has(word)).length;
}

/**
 * Picks, below the general categories Shopee suggested, the one subcategory whose name shares the
 * most words with the title. A tie or no shared word picks nothing: a wrong category hides or
 * gets the listing taken down, which is worse than asking the reseller for a clearer title.
 */
export function chooseLeafBelow(
  tree: readonly ShopeeCategory[],
  parentIds: readonly number[],
  title: string,
): LeafChoice {
  const titleWords = significantWords(title);
  const scored = leavesBelow(tree, parentIds).map((leaf) => ({
    leaf,
    score: sharedWords(titleWords, leaf.name),
  }));
  const best = Math.max(0, ...scored.map((entry) => entry.score));
  const winners = scored.filter((entry) => entry.score === best);
  const [winner] = winners;
  if (best > 0 && winners.length === 1 && winner !== undefined) {
    return { kind: "leaf", categoryId: winner.leaf.categoryId };
  }
  const candidates = best > 0 ? winners : scored;
  const names = candidates.flatMap(({ leaf }) => (leaf.name === null ? [] : [leaf.name]));
  return { kind: "ambiguous", options: [...new Set(names)].slice(0, MAX_OPTIONS) };
}
