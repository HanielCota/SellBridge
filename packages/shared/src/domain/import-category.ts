import { stripAccents } from "./text.ts";

/** A category as the catalog import knows it: the spreadsheet may name it by slug or by name. */
export interface ImportCategory {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

export const UNKNOWN_CATEGORY_PREFIX = "Categoria desconhecida:";
const SUGGESTIONS_PREFIX = "Categorias parecidas:";
const ALL_CATEGORIES_PREFIX = "Categorias que existem:";
const MAX_SUGGESTIONS = 3;
/** Below this bigram overlap a category is not "close"; the whole list is shown instead. */
const MIN_SIMILARITY = 0.5;

/** "  Beleza   e Cuidados " and "beleza e cuidados" are the same key; accents do not count. */
export function categoryKey(text: string): string {
  return stripAccents(text).trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Finds a category id by its slug or its name, ignoring case, accents and extra spaces.
 * A slug wins when one category's slug equals another one's name.
 */
export function categoryIdResolver(
  categories: readonly ImportCategory[],
): (value: string) => string | undefined {
  const idByKey = new Map<string, string>();
  for (const category of categories) {
    idByKey.set(categoryKey(category.name), category.id);
  }
  for (const category of categories) {
    idByKey.set(categoryKey(category.slug), category.id);
  }
  return (value) => idByKey.get(categoryKey(value));
}

function bigrams(key: string): string[] {
  const compact = key.replace(/[\s-]/g, "");
  const pairs: string[] = [];
  for (let index = 0; index < compact.length - 1; index += 1) {
    pairs.push(compact.slice(index, index + 2));
  }
  return pairs;
}

/** Dice coefficient over letter pairs: 1 for the same word, 0 for nothing in common. */
function similarity(first: string, second: string): number {
  const firstPairs = bigrams(first);
  const secondPairs = bigrams(second);
  if (firstPairs.length === 0 || secondPairs.length === 0) {
    return 0;
  }
  const remaining = [...secondPairs];
  let shared = 0;
  for (const pair of firstPairs) {
    const index = remaining.indexOf(pair);
    if (index === -1) {
      continue;
    }
    shared += 1;
    remaining.splice(index, 1);
  }
  return (2 * shared) / (firstPairs.length + secondPairs.length);
}

function categoryScore(value: string, category: ImportCategory): number {
  const key = categoryKey(value);
  const nameKey = categoryKey(category.name);
  const containsScore = nameKey.includes(key) || key.includes(nameKey) ? 1 : 0;
  return Math.max(
    containsScore,
    similarity(key, nameKey),
    similarity(key, categoryKey(category.slug)),
  );
}

/**
 * The row error for a category nobody has: the value received and the closest categories by
 * name, or every category when none is close.
 */
export function unknownCategoryReason(
  value: string,
  categories: readonly ImportCategory[],
): string {
  const received = `${UNKNOWN_CATEGORY_PREFIX} ${value.trim()}`;
  if (categories.length === 0) {
    return received;
  }
  const close = categories
    .map((category) => ({ name: category.name, score: categoryScore(value, category) }))
    .filter((entry) => entry.score >= MIN_SIMILARITY)
    .toSorted((first, second) => second.score - first.score)
    .slice(0, MAX_SUGGESTIONS);
  if (close.length > 0) {
    return `${received}. ${SUGGESTIONS_PREFIX} ${close.map((entry) => entry.name).join(", ")}`;
  }
  const names = categories
    .map((category) => category.name)
    .toSorted((first, second) => first.localeCompare(second, "pt-BR"));
  return `${received}. ${ALL_CATEGORIES_PREFIX} ${names.join(", ")}`;
}

/** The category names an unknown-category reason suggests, as the supplier should read them. */
export function suggestedCategories(reason: string): string | null {
  for (const prefix of [SUGGESTIONS_PREFIX, ALL_CATEGORIES_PREFIX]) {
    const start = reason.lastIndexOf(`. ${prefix} `);
    if (start !== -1) {
      return `Uma destas categorias: ${reason.slice(start + prefix.length + 3)}`;
    }
  }
  return null;
}
