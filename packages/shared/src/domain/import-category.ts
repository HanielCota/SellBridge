import { stripAccents } from "./text.ts";

/** A category as the catalog import knows it: the spreadsheet may name it by slug or by name. */
export interface ImportCategory {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

const MAX_SUGGESTIONS = 3;
/** Below this bigram overlap a category is not "close" enough to suggest. */
const MIN_SIMILARITY = 0.5;

/** "  Beleza   e Cuidados " and "beleza e cuidados" are the same key; accents do not count. */
function categoryKey(text: string): string {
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
 * The notice for a category nobody has. The row still imports, without a category, the way a
 * product read from an ERP arrives; it stays off sale until someone picks one of the fixed
 * categories, so a supplier's own naming never blocks the whole spreadsheet. A product the
 * import updates keeps the category it already had, and the notice says so.
 */
export function unknownCategoryNotice(
  value: string,
  categories: readonly ImportCategory[],
  options: { keepsCurrentCategory: boolean } = { keepsCurrentCategory: false },
): string {
  const outcome = options.keepsCurrentCategory
    ? "o produto continua com a categoria que já tinha."
    : "o produto entra sem categoria e só vai à venda depois que alguém escolher uma na lista de produtos.";
  const notice = `A categoria "${value.trim()}" não existe no SellBridge: ${outcome}`;
  const close = categories
    .map((category) => ({ name: category.name, score: categoryScore(value, category) }))
    .filter((entry) => entry.score >= MIN_SIMILARITY)
    .toSorted((first, second) => second.score - first.score)
    .slice(0, MAX_SUGGESTIONS);
  if (close.length === 0) {
    return notice;
  }
  return `${notice} Parecidas: ${close.map((entry) => entry.name).join(", ")}.`;
}
