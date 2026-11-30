import { isNoGtin, NO_GTIN } from "./product-fiscal.ts";
import { cellProblemReason, WEIGHT_IN_KILOGRAMS_PROBLEM } from "./product-csv-problems.ts";

/**
 * Item 18: the CSV columns that become Mercado Livre attributes. The marketplace refuses a
 * listing whose category requires brand, model or barcode and gets none, and needs the package
 * size to quote shipping; the import used to leave all of them out.
 */

/** Longest value the marketplace accepts in an attribute (same rule as the product form). */
const MAX_ATTRIBUTE_LENGTH = 255;
const MAX_PACKAGE_GRAMS = 100_000;
const MAX_PACKAGE_CENTIMETERS = 300;

interface TextColumn {
  readonly column: string;
  readonly attribute: string;
  readonly label: string;
}

interface MeasureColumn extends TextColumn {
  readonly unit: "g" | "cm";
  readonly unitName: string;
  readonly maximum: number;
}

const TEXT_COLUMNS: readonly TextColumn[] = [
  { column: "marca", attribute: "BRAND", label: "Marca" },
  { column: "modelo", attribute: "MODEL", label: "Modelo" },
];

const MEASURE_COLUMNS: readonly MeasureColumn[] = [
  {
    column: "peso_g",
    attribute: "SELLER_PACKAGE_WEIGHT",
    label: "Peso",
    unit: "g",
    unitName: "gramas",
    maximum: MAX_PACKAGE_GRAMS,
  },
  ...(
    [
      ["altura_cm", "SELLER_PACKAGE_HEIGHT", "Altura"],
      ["largura_cm", "SELLER_PACKAGE_WIDTH", "Largura"],
      ["comprimento_cm", "SELLER_PACKAGE_LENGTH", "Comprimento"],
    ] as const
  ).map(([column, attribute, label]) => ({
    column,
    attribute,
    label,
    unit: "cm" as const,
    unitName: "centímetros",
    maximum: MAX_PACKAGE_CENTIMETERS,
  })),
];

const GTIN_COLUMN = { column: "gtin", attribute: "GTIN", label: "GTIN" } as const;

export const PRODUCT_CSV_ATTRIBUTE_COLUMNS: readonly string[] = [
  ...TEXT_COLUMNS.map((entry) => entry.column),
  GTIN_COLUMN.column,
  ...MEASURE_COLUMNS.map((entry) => entry.column),
];

const GTIN_LENGTHS = new Set([8, 12, 13, 14]);

/** GS1 check digit: weights 3 and 1 alternate from the digit before the check digit. */
export function isValidGtin(value: string): boolean {
  if (!/^\d+$/.test(value) || !GTIN_LENGTHS.has(value.length)) {
    return false;
  }
  // Digits only (checked above), so splitting by character is safe.
  const digits = value.split("").map(Number);
  const check = digits.pop();
  const sum = digits
    .toReversed()
    .reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** "32,5" or "32.5", above zero, at most one decimal place; null otherwise. */
function parseMeasure(input: string, maximum: number): number | null {
  if (!/^\d+(?:[,.]\d)?$/.test(input)) {
    return null;
  }
  const value = Number(input.replace(",", "."));
  return value > 0 && value <= maximum ? value : null;
}

type AttributeResult = { attributes: Record<string, string> } | { reason: string };

function textAttribute(entry: TextColumn, value: string): AttributeResult {
  if (value.length > MAX_ATTRIBUTE_LENGTH) {
    return { reason: `${entry.label}: até ${MAX_ATTRIBUTE_LENGTH} caracteres` };
  }
  return { attributes: { [entry.attribute]: value } };
}

/** Below this, a short number is not taken for a GTIN that lost its leading zeros. */
const MIN_GTIN_DIGITS_WITHOUT_ZEROS = 7;

/**
 * A spreadsheet saves a GTIN as a number and drops its leading zeros (036000291452 arrives as
 * 36000291452): it is padded to the next GTIN length. Zeros do not change the check digit, so
 * `isValidGtin` still refuses a wrong code.
 */
function withLostLeadingZeros(value: string): string {
  if (/^\d+$/.test(value) && value.length >= MIN_GTIN_DIGITS_WITHOUT_ZEROS) {
    const length = [...GTIN_LENGTHS].find((candidate) => candidate >= value.length);
    return length === undefined ? value : value.padStart(length, "0");
  }
  return value;
}

function gtinAttribute(value: string): AttributeResult {
  if (isNoGtin(value)) {
    return { attributes: { [GTIN_COLUMN.attribute]: NO_GTIN } };
  }
  const gtin = withLostLeadingZeros(value);
  if (!isValidGtin(gtin)) {
    return {
      reason: `GTIN: "${value}" não é um código de barras válido (8, 12, 13 ou 14 dígitos com dígito verificador, ou SEM GTIN)`,
    };
  }
  return { attributes: { [GTIN_COLUMN.attribute]: gtin } };
}

const GRAMS_PER_KILOGRAM = 1000;
/** Below this, a package weight with decimals ("1,2") is kilograms typed in the grams column. */
const MIN_DECIMAL_PACKAGE_GRAMS = 10;

// "0,5" in the grams column went to the marketplaces as half a gram and shipping was quoted on it.
function looksLikeKilograms(grams: number): boolean {
  return grams < 1 || (grams % 1 !== 0 && grams < MIN_DECIMAL_PACKAGE_GRAMS);
}

function measureAttribute(entry: MeasureColumn, value: string): AttributeResult {
  const measure = parseMeasure(value, entry.maximum);
  if (measure === null) {
    return {
      reason: `${entry.label}: "${value}" deve ser um número em ${entry.unitName}, acima de 0 e até ${entry.maximum}`,
    };
  }
  if (entry.column === "peso_g" && looksLikeKilograms(measure)) {
    return {
      reason: cellProblemReason(
        entry.label,
        WEIGHT_IN_KILOGRAMS_PROBLEM,
        `Escreva em gramas: ${value} kg são ${Math.round(measure * GRAMS_PER_KILOGRAM)} g`,
      ),
    };
  }
  return { attributes: { [entry.attribute]: `${measure} ${entry.unit}` } };
}

function attributeFor(column: string, value: string): AttributeResult {
  const text = TEXT_COLUMNS.find((entry) => entry.column === column);
  if (text !== undefined) {
    return textAttribute(text, value);
  }
  const measure = MEASURE_COLUMNS.find((entry) => entry.column === column);
  if (measure !== undefined) {
    return measureAttribute(measure, value);
  }
  return gtinAttribute(value);
}

/**
 * The attributes of one CSV line, keyed by Mercado Livre id. Blank cells are left out, so an
 * update keeps the value the product already has. Every bad cell is named, joined by "; ", so
 * one round of fixes clears the line.
 */
export function parseCsvAttributes(values: Readonly<Record<string, string>>): AttributeResult {
  const results = PRODUCT_CSV_ATTRIBUTE_COLUMNS.flatMap((column) => {
    const value = (values[column] ?? "").trim();
    return value === "" ? [] : [attributeFor(column, value)];
  });
  const failures = results.flatMap((result) => ("reason" in result ? [result.reason] : []));
  if (failures.length > 0) {
    return { reason: failures.join("; ") };
  }
  return {
    attributes: Object.assign(
      {},
      ...results.map((result) => ("attributes" in result ? result.attributes : {})),
    ),
  };
}

/** "32.5 cm" → "32,5"; blank when stored in another unit or in a form the import refuses. */
function formatMeasure(entry: MeasureColumn, stored: string): string {
  const match = /^(\d+(?:\.\d+)?) (g|cm)$/.exec(stored.trim());
  if (match === null || match[2] !== entry.unit) {
    return "";
  }
  const cell = (match[1] ?? "").replace(".", ",");
  return parseMeasure(cell, entry.maximum) === null ? "" : cell;
}

/**
 * A product's Mercado Livre attributes as spreadsheet cells, keyed by column: what
 * `parseCsvAttributes` reads back. A blank cell keeps the stored value on a re-import, so a
 * measure the import cannot take is left blank rather than changed.
 */
export function formatCsvAttributes(
  attributes: Readonly<Record<string, string>>,
): Record<string, string> {
  const texts = TEXT_COLUMNS.map((entry) => [entry.column, attributes[entry.attribute] ?? ""]);
  const gtin = [GTIN_COLUMN.column, attributes[GTIN_COLUMN.attribute] ?? ""];
  const measures = MEASURE_COLUMNS.map((entry) => {
    const stored = attributes[entry.attribute];
    return [entry.column, stored === undefined ? "" : formatMeasure(entry, stored)];
  });
  return Object.fromEntries([...texts, gtin, ...measures]);
}
