/**
 * Standard body measures used when SellBridge creates a size chart in a seller's account. They
 * are the common Brazilian market tables (decision 2026-12-08: market table now, the ABNT norms
 * may replace it later); every value is a body measure in centimetres.
 */

export type BodyMeasure = "chest" | "waist" | "hip" | "foot";

export interface MeasureRange {
  readonly fromCm: number;
  readonly toCm: number;
}

export interface StandardSizeRow {
  /** The size as the item shows it ("M", "40"). */
  readonly size: string;
  /** Numeric sizes the row stands for, for Mercado Livre's standard-size list. */
  readonly equivalentSizes: readonly string[];
  readonly measures: Readonly<Partial<Record<BodyMeasure, MeasureRange>>>;
}

export interface StandardSizeSystem {
  /** Part of the chart name: letters only, Mercado Livre refuses symbols there. */
  readonly label: string;
  readonly rows: readonly StandardSizeRow[];
}

const CLOTHING_RANGE_WIDTH_CM = 4;
const SHOE_SIZES = { first: 33, last: 46 } as const;
/** Foot length of a Brazilian 40; each size adds two thirds of a centimetre (the Paris point). */
const FOOT_LENGTH_OF_SIZE_40_CM = 26.5;
const PARIS_POINT_CM = 2 / 3;

function range(fromCm: number, widthCm = CLOTHING_RANGE_WIDTH_CM): MeasureRange {
  return { fromCm, toCm: fromCm + widthCm };
}

function evenSizes(first: number, last: number): number[] {
  return Array.from({ length: (last - first) / 2 + 1 }, (_, index) => first + index * 2);
}

function letterRow(
  size: string,
  equivalentSizes: readonly string[],
  [chest, waist, hip]: readonly [number, number, number],
): StandardSizeRow {
  return {
    size,
    equivalentSizes,
    measures: { chest: range(chest, 6), waist: range(waist, 6), hip: range(hip, 6) },
  };
}

const WOMEN_LETTERS: StandardSizeSystem = {
  label: "Letras",
  rows: [
    letterRow("PP", ["34"], [78, 60, 86]),
    letterRow("P", ["36", "38"], [84, 66, 92]),
    letterRow("M", ["40", "42"], [90, 72, 98]),
    letterRow("G", ["44", "46"], [96, 78, 104]),
    letterRow("GG", ["48", "50"], [102, 84, 110]),
    letterRow("XG", ["52"], [108, 90, 116]),
    letterRow("XGG", ["54"], [114, 96, 122]),
  ],
};

const MEN_LETTERS: StandardSizeSystem = {
  label: "Letras",
  rows: [
    letterRow("PP", ["36"], [82, 68, 86]),
    letterRow("P", ["38"], [88, 74, 92]),
    letterRow("M", ["40"], [94, 80, 98]),
    letterRow("G", ["42", "44"], [100, 86, 104]),
    letterRow("GG", ["46", "48"], [106, 92, 110]),
    letterRow("XG", ["50"], [112, 98, 116]),
    letterRow("XGG", ["52"], [118, 104, 122]),
  ],
};

/** Women's numbered sizes: bust grows 2 cm a size from 80 cm at 34; waist and hip follow it. */
const WOMEN_NUMBERS: StandardSizeSystem = {
  label: "Numeracao",
  rows: evenSizes(34, 54).map((size) => {
    const bust = 80 + (size - 34) * 2;
    return {
      size: String(size),
      equivalentSizes: [String(size)],
      measures: { chest: range(bust), waist: range(bust - 18), hip: range(bust + 8) },
    };
  }),
};

/** Men's numbered sizes: waist grows 2 cm a size from 72 cm at 36; chest and hip follow it. */
const MEN_NUMBERS: StandardSizeSystem = {
  label: "Numeracao",
  rows: evenSizes(36, 56).map((size) => {
    const waist = 72 + (size - 36) * 2;
    return {
      size: String(size),
      equivalentSizes: [String(size)],
      measures: { chest: range(waist + 16), waist: range(waist), hip: range(waist + 14) },
    };
  }),
};

const SHOES: StandardSizeSystem = {
  label: "Calcados",
  rows: Array.from({ length: SHOE_SIZES.last - SHOE_SIZES.first + 1 }, (_, index) => {
    const size = SHOE_SIZES.first + index;
    const foot = Math.round((FOOT_LENGTH_OF_SIZE_40_CM + (size - 40) * PARIS_POINT_CM) * 10) / 10;
    return {
      size: String(size),
      equivalentSizes: [String(size)],
      measures: { foot: range(foot, 0) },
    };
  }),
};

const WOMEN_GENDERS = new Set(["feminino"]);
const MEN_GENDERS = new Set(["masculino", "sem gênero", "unissex"]);

export function normalizedSize(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

function systemWithSize(
  systems: readonly StandardSizeSystem[],
  size: string,
): StandardSizeSystem | null {
  const wanted = normalizedSize(size);
  return (
    systems.find(({ rows }) => rows.some((row) => normalizedSize(row.size) === wanted)) ?? null
  );
}

/**
 * The standard table that has the item's size: shoes when the chart measures feet, else the
 * clothing table of its gender (letters or numbers). Null for a gender or size not covered
 * (children, "Único"): SellBridge then creates no chart.
 */
export function standardSizeSystem(item: {
  gender: string;
  size: string;
  measuresFeet: boolean;
}): StandardSizeSystem | null {
  if (item.measuresFeet) {
    return systemWithSize([SHOES], item.size);
  }
  const gender = normalizedSize(item.gender);
  if (WOMEN_GENDERS.has(gender)) {
    return systemWithSize([WOMEN_LETTERS, WOMEN_NUMBERS], item.size);
  }
  if (MEN_GENDERS.has(gender)) {
    return systemWithSize([MEN_LETTERS, MEN_NUMBERS], item.size);
  }
  return null;
}
