/**
 * Brazilian phone numbers in free text, through the disguises people use: digits pulled apart by
 * any separator, numbers spelled out, letters that look like digits, a digit too many, two
 * numbers in a row. Order numbers, CEP, prices, tracking codes, dates and times are left alone.
 * Works on text already lowercased, without accents and invisible characters (`plainText`).
 */

/** Spoken digits, and the two-digit area codes people say as one word. */
const NUMBER_WORDS: Readonly<Record<string, string>> = {
  zero: "0",
  um: "1",
  uma: "1",
  dois: "2",
  duas: "2",
  tres: "3",
  quatro: "4",
  cinco: "5",
  seis: "6",
  meia: "6",
  sete: "7",
  oito: "8",
  nove: "9",
  dez: "10",
  onze: "11",
  doze: "12",
  treze: "13",
  quatorze: "14",
  catorze: "14",
  quinze: "15",
  dezesseis: "16",
  dezessete: "17",
  dezoito: "18",
  dezenove: "19",
};

/** The tens people say for area codes from 21 up and for digit pairs: "vinte e um", "noventa". */
const TENS_WORDS: Readonly<Record<string, string>> = {
  vinte: "2",
  trinta: "3",
  quarenta: "4",
  cinquenta: "5",
  cincoenta: "5",
  sessenta: "6",
  setenta: "7",
  oitenta: "8",
  noventa: "9",
};

const UNIT_WORDS = "um|uma|dois|duas|tres|quatro|cinco|seis|meia|sete|oito|nove";

const TENS_NUMBER = new RegExp(
  String.raw`(?<![a-z])(${Object.keys(TENS_WORDS).join("|")})(?:\s+e\s+(${UNIT_WORDS}))?(?![a-z])`,
  "g",
);

function tensAsDigits(_match: string, tens: string, unit: string | undefined): string {
  const tensDigit = TENS_WORDS[tens] ?? "";
  const unitDigit = unit === undefined ? "0" : (NUMBER_WORDS[unit] ?? "0");
  return `${tensDigit}${unitDigit}`;
}

const NUMBER_WORD = new RegExp(
  `(?<![a-z])(?:${Object.keys(NUMBER_WORDS).join("|")})(?![a-z])`,
  "g",
);

/** Letters typed for the digit they look like, only right next to a digit: "9O765", "1l98…". */
const LOOKALIKE_DIGITS: ReadonlyMap<string, string> = new Map([
  ["o", "0"],
  ["l", "1"],
  ["i", "1"],
  ["s", "5"],
]);
const LOOKALIKE = /(?<=\d)[olis](?![a-z])|(?<![a-z])[olis](?=\d)/g;

/** Codes that are all digits and letters but never a phone: tracking, listings, legacy order references. */
const NON_CONTACT_CODES = /[a-z]{2}\d{9}[a-z]{2}|mlb\d+|sim-[a-z0-9]+/g;

/** Up to five of the characters people put between digits; a slash or a letter ends the run. */
const SEPARATOR = String.raw`[\s().\-_*,:–—]{0,5}`;
const DIGIT_RUN = new RegExp(String.raw`\d(?:${SEPARATOR}\d)*`, "g");

/** A price as written in Brazil: thousands with dots and the cents after a comma. */
const PRICE_SHAPE = /^\d{1,3}(?:\.\d{3})+(?:,\d{2})?$|^\d+,\d{2}$/;

/** A landline without area code needs its separator ("3333-4444"): eight bare digits are a CEP. */
const LANDLINE_SHAPE = /^\d{4}[\s.-]\d{4}$/;

/** A short number right after these words is the document they name, not a phone. */
const DOCUMENT_BEFORE =
  /(?:nota|fiscal|nf|nfe|codigo|cod|protocolo|rastreio|rastreamento|lote|sku|ref|(?:pedido|numero|nota|peca|modelo|serie)\s*(?:no|n\.|#)?)\s*[:#.]?\s*$/;

/** The longest digit string a phone takes: 55 + area code + nine digits. */
const LONGEST_PHONE = 13;

/**
 * The shapes of an NF-e access key (44 digits, whole or in groups of four) and of a boleto's
 * typed line (47 digits, or 48 for utilities). Only the real shapes count: matching the digit
 * count alone would let a phone padded with digits up to 44 slip through.
 */
const DOCUMENT_KEY_SHAPES: readonly RegExp[] = [
  /^\d{44}$/,
  /^\d{4}(?:[\s.]\d{4}){10}$/,
  /^\d{47}$/,
  /^\d{5}\.?\d{5}\s?\d{5}\.?\d{6}\s?\d{5}\.?\d{6}\s?\d\s?\d{14}$/,
  /^\d{48}$/,
  /^\d{11}[\s-]?\d(?:\s\d{11}[\s-]?\d){3}$/,
];

/** Sizes go up by one or two ("38 39 40", "36 38 40"); a phone's digit groups never line up so. */
const LARGEST_LIST_STEP = 2;

/** Model years a product names ("2015 2016"), not a landline's two halves. */
const YEAR = /^(?:19|20)\d{2}$/;

function spelledAsDigits(text: string): string {
  return text
    .replace(TENS_NUMBER, tensAsDigits)
    .replace(NUMBER_WORD, (word) => NUMBER_WORDS[word] ?? word)
    .replace(/(?<![a-z\d])0\s*x\s*x\s*/g, "0")
    .replace(LOOKALIKE, (letter) => LOOKALIKE_DIGITS.get(letter) ?? letter)
    .replace(NON_CONTACT_CODES, " ");
}

/** Drops the country code (55) and the trunk prefix (0) a long-distance call adds. */
function nationalDigits(digits: string): string {
  if (digits.length >= 11 && digits.startsWith("0")) {
    return nationalDigits(digits.slice(1));
  }
  if (digits.length >= 12 && digits.startsWith("55")) {
    return digits.slice(2);
  }
  return digits;
}

function hasAreaCode(digits: string): boolean {
  return /^[1-9][1-9]/.test(digits);
}

interface Candidate {
  digits: string;
  /** The digit groups the candidate joins, in order. */
  groups: readonly string[];
  /** The candidate as typed, separators included. */
  shape: string;
  /** Right after a word that names a document ("nota fiscal 9876…"). */
  afterDocumentWord: boolean;
}

/** Two model years in a row ("2015-2016", "2023 2024"). */
function isYearPair(groups: readonly string[]): boolean {
  const [first, second] = groups;
  if (groups.length !== 2 || first === undefined || second === undefined) {
    return false;
  }
  return YEAR.test(first) && YEAR.test(second) && Number(second) - Number(first) === 1;
}

/** Three or more same-width numbers going up in one even step: sizes or years listed in order. */
function isAscendingList(groups: readonly string[]): boolean {
  const [first, second] = groups;
  if (groups.length < 3 || first === undefined || second === undefined || first.length < 2) {
    return false;
  }
  const step = Number(second) - Number(first);
  if (step < 1 || step > LARGEST_LIST_STEP) {
    return false;
  }
  return groups.every(
    (group, index) =>
      group.length === first.length && Number(group) === Number(first) + step * index,
  );
}

function isPhoneNumber(candidate: Candidate): boolean {
  const { digits: typed, groups, shape, afterDocumentWord } = candidate;
  if (isYearPair(groups) || isAscendingList(groups)) {
    return false;
  }
  const digits = nationalDigits(typed);
  if (digits.length === 8) {
    return !afterDocumentWord && /^[2-5]/.test(digits) && LANDLINE_SHAPE.test(shape);
  }
  if (digits.length === 9) {
    return !afterDocumentWord && digits.startsWith("9");
  }
  if (digits.length === 10) {
    return hasAreaCode(digits) && /^[2-5]/.test(digits.slice(2));
  }
  if (digits.length === 11) {
    return hasAreaCode(digits) && digits[2] === "9";
  }
  return false;
}

/**
 * Every stretch of consecutive digit groups in a run that is short enough to be a phone: catches
 * a number with a digit added before or after it, and two numbers typed one after the other.
 */
function candidatesIn(run: string, afterDocumentWord: boolean): Candidate[] {
  const groups = Array.from(run.matchAll(/\d+/g));
  return groups.flatMap((first, start) => {
    const found: Candidate[] = [];
    const joined: string[] = [];
    for (const group of groups.slice(start)) {
      joined.push(group[0]);
      const digits = joined.join("");
      if (digits.length > LONGEST_PHONE) {
        break;
      }
      const shape = run.slice(first.index, group.index + group[0].length);
      found.push({
        digits,
        groups: [...joined],
        shape,
        afterDocumentWord: afterDocumentWord && start === 0,
      });
    }
    return found;
  });
}

/** An NF-e access key or a boleto line typed in groups: a document number, not phones. */
function isDocumentKey(run: string): boolean {
  return DOCUMENT_KEY_SHAPES.some((shape) => shape.test(run));
}

/** Whether `plain` (see `plainText`) holds a Brazilian phone number. */
export function hasPhone(plain: string): boolean {
  const text = spelledAsDigits(plain);
  return Array.from(text.matchAll(DIGIT_RUN)).some((match) => {
    const run = match[0];
    if (PRICE_SHAPE.test(run) || isDocumentKey(run)) {
      return false;
    }
    const before = text.slice(Math.max(0, match.index - 24), match.index);
    return candidatesIn(run, DOCUMENT_BEFORE.test(before)).some(isPhoneNumber);
  });
}
