import {
  fitListingTitle,
  LISTING_TITLE_MAX_LENGTH,
  LISTING_TITLE_MIN_LENGTH,
} from "../schemas/stores.ts";
import { colorsIn, hasOnlyColorsOf } from "./color-words.ts";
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

/** Spaces and the symbols above: "40*60cm" is two words, since a title may not carry the "*". */
const WORD_BREAKS = /[\s@#$*!?|<>{}[\]~^_=\\]+/u;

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
  | "color_changed"
  | "forbidden_word"
  | "contact"
  | "symbol";

export interface AiTitleCandidate {
  readonly title: string;
  /** The supplier's title (or the model name of a grouped listing) the AI rewrote. */
  readonly sourceTitle: string;
  readonly brand: string | null;
  /** Colour and material of the product sheet; without the colour when the title names a group. */
  readonly sheetFacts: readonly string[];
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

/**
 * Two titles are the same when they read the same, whatever the case, accents or punctuation.
 * Another order is another title (decision of 23/12/2026): "Tênis Feminino Casual" is the natural
 * rewrite of "Tênis Casual Feminino", and refusing it left only odd ones for a short name.
 */
export function listingTitleKey(title: string): string {
  return foldedText(title);
}

function sameTitle(first: string, second: string): boolean {
  return listingTitleKey(first) === listingTitleKey(second);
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

/**
 * A pink shoe is never announced as blue: the colours of the supplier's title are kept, no other
 * is added, and a title without one may only gain the colour of the product sheet.
 */
function keepsColors({ title, sourceTitle, sheetFacts }: AiTitleCandidate): boolean {
  if (colorsIn(sourceTitle).size > 0) {
    return hasOnlyColorsOf(title, sourceTitle) && hasOnlyColorsOf(sourceTitle, title);
  }

  return hasOnlyColorsOf(title, sheetFacts.join(" "));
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

  if (!keepsColors(candidate)) {
    return "color_changed";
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
 * title and from the other titles it is given (reordering the same words does not
 * count as different).
 *
 * @returns Why the title is refused, or null when it may be used.
 */
export function aiTitleRefusal(candidate: AiTitleCandidate): AiTitleRefusal | null {
  const formRefusal = refusalOfForm(candidate.title);

  if (formRefusal !== null) {
    return formRefusal;
  }

  if (sameTitle(candidate.title, candidate.sourceTitle)) {
    return "same_as_supplier";
  }

  if (candidate.otherTitles.some((other) => sameTitle(candidate.title, other))) {
    return "same_as_other_reseller";
  }

  return refusalOfMeaning(candidate);
}

/**
 * Words a title must keep for the facts check: the product type, the brand and every word with a
 * number, a gender or a colour, as the supplier wrote them. The AI gets them named, since a title that
 * drops one is refused.
 */
export function requiredTitleWords(sourceTitle: string, brand: string | null): string[] {
  const main = mainWord(sourceTitle);
  const factWords = sourceTitle
    .split(WORD_BREAKS)
    .filter(
      (word) =>
        /\d/u.test(word) ||
        gendersIn(word) !== "" ||
        colorsIn(word).size > 0 ||
        foldedText(word) === main,
    );
  const brandInTitle =
    brand !== null &&
    !isNoBrand(brand) &&
    foldedText(brand) !== "" &&
    foldedText(sourceTitle).includes(foldedText(brand));
  return [...new Set(brandInTitle ? [...factWords, brand.trim()] : factWords)];
}

/**
 * Fits an AI title into the marketplace limit at a whole word and drops the connectors a cut
 * leaves at the end ("... Calça Pantalona e"), which read as a broken title. A title that already
 * fits keeps its last word, since in "Sérum com Vitamina E" the "E" is not a connector.
 */
export function fitAiTitle(title: string): string {
  const fitted = fitListingTitle(title);

  if (title.trim().length <= LISTING_TITLE_MAX_LENGTH) {
    return fitted;
  }

  const words = fitted.split(" ");
  const lastContentIndex = words.findLastIndex((word) => !CONNECTOR_WORDS.has(foldedText(word)));
  return words.slice(0, lastContentIndex + 1).join(" ");
}

function contentWords(title: string): Set<string> {
  return new Set(foldedWords(title).filter((word) => !CONNECTOR_WORDS.has(word)));
}

/**
 * How many words one title has that the other lacks, counted on the side with more and ignoring
 * connectors such as "de" and "com": replacing one word gives 1, replacing two gives 2.
 */
export function changedWordCount(first: string, second: string): number {
  const firstWords = contentWords(first);
  const secondWords = contentWords(second);
  const onlyInFirst = [...firstWords].filter((word) => !secondWords.has(word)).length;
  const onlyInSecond = [...secondWords].filter((word) => !firstWords.has(word)).length;
  return Math.max(onlyInFirst, onlyInSecond);
}

/** The fewest words a title changed against any of the others; Infinity when there are none. */
export function fewestChangedWords(title: string, others: readonly string[]): number {
  return Math.min(...others.map((other) => changedWordCount(title, other)));
}

/** Emoji-free, single-spaced text, so a listing reads the same as its source after the publish forms. */
function comparableText(text: string): string {
  return removeEmojis(text).replace(/\s+/g, " ").trim();
}

/** Whether the listing is empty or carries the supplier's text after form normalization. */
export function isSupplierText(listingText: string, supplierText: string): boolean {
  const listing = comparableText(listingText);

  if (listing === "") {
    return true;
  }

  return comparableText(supplierText) === listing;
}
