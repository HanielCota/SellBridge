import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { MAX_SEARCH_LENGTH } from "@sellbridge/shared/schemas";
import { stripAccents } from "@sellbridge/shared/text";
import { cardView } from "./model-card";

/** A name this short ("Bolsa") matches half a supplier's catalog, so the code goes along. */
const DISTINCTIVE_WORDS = 3;
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;
const COMBINING_MARK = /\p{M}/u;

function fold(text: string): string {
  return stripAccents(text).toLowerCase();
}

/**
 * The words the database folds exactly as we do. It expands others its own way ("½" becomes
 * " 1/2") or keeps a loose accent, and one word it cannot match empties the whole result.
 */
function searchableWords(text: string): string[] {
  return text
    .split(/\s+/)
    .filter((word) => !COMBINING_MARK.test(word) && PRINTABLE_ASCII.test(fold(word)));
}

/** Whole words only: a search cut in the middle of a word would still match, but reads broken. */
function joinWithinLimit(words: readonly string[]): string {
  return words.reduce((query, word) => {
    const longer = query === "" ? word : `${query} ${word}`;
    return longer.length > MAX_SEARCH_LENGTH ? query : longer;
  }, "");
}

/**
 * The Catálogo search that finds one card: the name it shows, kept to the words of the product
 * the search really reads (a model's name may differ from its colours' names), or its code when
 * the name says too little. Undefined when neither can be searched, which lists everything.
 */
export function productSearchQuery(product: SellableCatalogProduct): string | undefined {
  const readable = searchableWords(product.title).map(fold).join(" ");
  const words = searchableWords(cardView(product).title).filter((word) =>
    readable.includes(fold(word)),
  );
  const code = words.length < DISTINCTIVE_WORDS ? searchableWords(product.sku) : [];
  const query = joinWithinLimit([...words, ...code]);
  return query === "" ? undefined : query;
}
