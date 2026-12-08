import { LISTING_TITLE_MAX_LENGTH, LISTING_TITLE_MIN_LENGTH } from "../schemas/stores.ts";
import { findContactDetails } from "./contact-detection.ts";
import { hasEmoji, removeEmojis } from "./emoji.ts";
import { isNoBrand } from "./product-brand.ts";
import { stripAccents } from "./text.ts";

/**
 * Words a marketplace title must not carry: promises and terms the marketplace adds itself
 * (Mercado Livre "publicacao-de-produtos": no free shipping, instalments, returns, condition,
 * discounts, and never "estoque"), plus claims the AI cannot back up.
 */
const FORBIDDEN_TITLE_WORDS: ReadonlySet<string> = new Set([
  "original",
  "originais",
  "oficial",
  "melhor",
  "melhores",
  "promocao",
  "oferta",
  "ofertas",
  "desconto",
  "descontos",
  "barato",
  "barata",
  "imperdivel",
  "liquidacao",
  "gratis",
  "frete",
  "parcelamento",
  "parcelado",
  "juros",
  "devolucao",
  "estoque",
  "novo",
  "usado",
  "usada",
  "seminovo",
  "seminova",
  "garantia",
  "lancamento",
]);

/** Gender words the title has to keep as they are: Mercado Livre refuses a title that contradicts the gender. */
const GENDER_STEMS = ["masculin", "feminin", "infantil", "unissex", "menino", "menina"] as const;

/** Symbols Shopee may refuse (`error_title_character_forbidden`) and that read as spam. */
const FORBIDDEN_SYMBOLS = /[@#$*!?|<>{}[\]~^_=\\]/u;

const CONNECTOR_WORDS: ReadonlySet<string> = new Set([
  "a",
  "o",
  "as",
  "os",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "e",
  "em",
  "com",
  "para",
  "sem",
  "kit",
]);

const SHORTEST_MAIN_WORD = 3;

export type AiTitleRefusal =
  | "length"
  | "same_as_supplier"
  | "same_as_other_reseller"
  | "number_changed"
  | "brand_missing"
  | "main_word_missing"
  | "gender_changed"
  | "forbidden_word"
  | "contact"
  | "symbol";

export interface AiTitleCandidate {
  readonly title: string;
  /** The supplier's title (or the model name of a grouped listing) the AI rewrote. */
  readonly sourceTitle: string;
  readonly brand: string | null;
  /** Titles other resellers already have for the same product. */
  readonly otherTitles: readonly string[];
}

function foldedWords(text: string): string[] {
  return stripAccents(text)
    .toLowerCase()
    .split(/[^\p{L}\p{N}%]+/u)
    .filter((word) => word !== "");
}

function foldedText(text: string): string {
  return foldedWords(text).join(" ");
}

function sameWords(first: string, second: string): boolean {
  const firstWords = foldedWords(first).toSorted();
  const secondWords = foldedWords(second).toSorted();
  return firstWords.join(" ") === secondWords.join(" ");
}

function numbersIn(text: string): string {
  const matches = text.match(/\d+(?:[.,]\d+)*/g) ?? [];
  return [...new Set(matches.map((match) => match.replaceAll(",", ".")))].toSorted().join("|");
}

/** The product type usually opens a Brazilian title ("Cropped ...", "Kit 10 Panos ..."). */
function mainWord(sourceTitle: string): string | undefined {
  return foldedWords(sourceTitle).find(
    (word) =>
      word.length >= SHORTEST_MAIN_WORD &&
      !CONNECTOR_WORDS.has(word) &&
      !FORBIDDEN_TITLE_WORDS.has(word) &&
      /^\p{L}+$/u.test(word),
  );
}

function gendersIn(text: string): string {
  const words = foldedWords(text);
  return GENDER_STEMS.filter((stem) => words.some((word) => word.startsWith(stem))).join("|");
}

function keepsBrand(candidate: AiTitleCandidate): boolean {
  const { brand, sourceTitle, title } = candidate;

  if (brand === null || isNoBrand(brand)) {
    return true;
  }

  const brandWords = foldedText(brand);

  if (brandWords === "" || !foldedText(sourceTitle).includes(brandWords)) {
    return true;
  }

  return foldedText(title).includes(brandWords);
}

/** Refused even when the supplier wrote it: the marketplace moderates the listing, not the supplier. */
function hasForbiddenWord(title: string): boolean {
  return foldedWords(title).some((word) => FORBIDDEN_TITLE_WORDS.has(word));
}

function refusalOfForm(title: string): AiTitleRefusal | null {
  if (title.length < LISTING_TITLE_MIN_LENGTH || title.length > LISTING_TITLE_MAX_LENGTH) {
    return "length";
  }

  if (hasEmoji(title) || FORBIDDEN_SYMBOLS.test(title)) {
    return "symbol";
  }

  if (findContactDetails(title).length > 0) {
    return "contact";
  }

  return null;
}

function refusalOfMeaning(candidate: AiTitleCandidate): AiTitleRefusal | null {
  const { title, sourceTitle } = candidate;

  if (numbersIn(title) !== numbersIn(sourceTitle)) {
    return "number_changed";
  }

  if (!keepsBrand(candidate)) {
    return "brand_missing";
  }

  const main = mainWord(sourceTitle);

  if (main !== undefined && !foldedWords(title).includes(main)) {
    return "main_word_missing";
  }

  if (gendersIn(title) !== gendersIn(sourceTitle)) {
    return "gender_changed";
  }

  if (hasForbiddenWord(title)) {
    return "forbidden_word";
  }

  return null;
}

/**
 * Checks a title the AI wrote before it can reach a marketplace (decision of 07/12/2026: the
 * reseller's title says the same as the supplier's in other words). It must fit every
 * marketplace, keep the facts and search words, promise nothing, and differ from the supplier's
 * title and from every other reseller's title of the product (reordering the same words does not
 * count as different).
 *
 * @returns Why the title is refused, or null when it may be used.
 */
export function aiTitleRefusal(candidate: AiTitleCandidate): AiTitleRefusal | null {
  const formRefusal = refusalOfForm(candidate.title);

  if (formRefusal !== null) {
    return formRefusal;
  }

  if (sameWords(candidate.title, candidate.sourceTitle)) {
    return "same_as_supplier";
  }

  if (candidate.otherTitles.some((other) => sameWords(candidate.title, other))) {
    return "same_as_other_reseller";
  }

  return refusalOfMeaning(candidate);
}

/** Emoji-free, single-spaced text, so a listing reads the same as its source after the publish forms. */
function comparableText(text: string): string {
  return removeEmojis(text).replace(/\s+/g, " ").trim();
}

/**
 * Whether a listing still carries the supplier's text: the same text, or its beginning (titles
 * and descriptions are cut to the marketplace limit). Anything else is the AI's or the
 * reseller's own and is kept.
 */
export function isSupplierText(listingText: string, supplierText: string): boolean {
  const listing = comparableText(listingText);

  if (listing === "") {
    return true;
  }

  return comparableText(supplierText).startsWith(listing);
}
