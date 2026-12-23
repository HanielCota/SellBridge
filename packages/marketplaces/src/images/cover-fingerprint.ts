const COLUMNS = 9;
const ROWS = 8;
const BITS_PER_HALF = 32;
const HEX_DIGITS_PER_HALF = 8;
const FINGERPRINT_PATTERN = /^[0-9a-f]{16}$/u;
const MAX_INPUT_PIXELS = 25_000_000;
const WHITE = "#ffffff";
/** Smaller steps between neighbours are compression noise on the white, not the product. */
const MIN_GREY_STEP = 1;

/** Divides evenly by the 9 columns and the 8 rows of the fingerprint. */
export const FINGERPRINT_SIDE_IN_PIXELS = 288;
const CELL_WIDTH = FINGERPRINT_SIDE_IN_PIXELS / COLUMNS;
const CELL_HEIGHT = FINGERPRINT_SIDE_IN_PIXELS / ROWS;
const PIXELS_PER_CELL = CELL_WIDTH * CELL_HEIGHT;

/** A fingerprint read into two 32-bit numbers, ready to be compared many times. */
export type ParsedFingerprint = readonly [number, number];

/** Part of a square of `FINGERPRINT_SIDE_IN_PIXELS`; right and bottom are not included. */
export interface GridCell {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function bitCount(value: number): number {
  let bits = value >>> 0;
  let count = 0;

  while (bits !== 0) {
    bits = (bits & (bits - 1)) >>> 0;
    count += 1;
  }

  return count;
}

function cellAt(column: number, row: number): GridCell {
  return {
    left: column * CELL_WIDTH,
    top: row * CELL_HEIGHT,
    right: (column + 1) * CELL_WIDTH,
    bottom: (row + 1) * CELL_HEIGHT,
  };
}

/**
 * The 64-bit difference hash copy finders commonly use: the photo as 9x8 greys, one bit per
 * neighbour on the right that is darker.
 *
 * @param inkIn - How dark one cell is in total: the sum of 255 minus the grey of its pixels.
 */
export function fingerprintFromInk(inkIn: (cell: GridCell) => number): ParsedFingerprint {
  const halves: [number, number] = [0, 0];

  for (let row = 0; row < ROWS; row += 1) {
    const inks = Array.from({ length: COLUMNS }, (_, column) => inkIn(cellAt(column, row)));

    for (let column = 0; column < COLUMNS - 1; column += 1) {
      const step = (inks[column + 1] ?? 0) - (inks[column] ?? 0);
      const bit = row * (COLUMNS - 1) + column;

      if (step > MIN_GREY_STEP * PIXELS_PER_CELL) {
        halves[bit < BITS_PER_HALF ? 0 : 1] |= 1 << (bit % BITS_PER_HALF);
      }
    }
  }

  return [halves[0] >>> 0, halves[1] >>> 0];
}

export function formatFingerprint(fingerprint: ParsedFingerprint): string {
  return fingerprint
    .map((half) => (half >>> 0).toString(16).padStart(HEX_DIGITS_PER_HALF, "0"))
    .join("");
}

/** @throws When the text is not 16 lowercase hex digits. */
export function parseFingerprint(fingerprint: string): ParsedFingerprint {
  if (FINGERPRINT_PATTERN.test(fingerprint)) {
    return [
      Number.parseInt(fingerprint.slice(0, HEX_DIGITS_PER_HALF), 16),
      Number.parseInt(fingerprint.slice(HEX_DIGITS_PER_HALF), 16),
    ];
  }

  throw new Error(`cover fingerprint is not 16 hex digits: ${fingerprint.slice(0, 40)}`);
}

/** How many of the 64 bits differ: 0 for the same picture, under 10 usually counts as a copy. */
export function fingerprintDistance(first: ParsedFingerprint, second: ParsedFingerprint): number {
  return bitCount(first[0] ^ second[0]) + bitCount(first[1] ^ second[1]);
}

/**
 * The fingerprint of a whole photo; the product's size and position change it.
 *
 * @returns 16 lowercase hex digits.
 * @throws When the bytes are not an image sharp can read.
 */
export async function coverFingerprint(bytes: Uint8Array): Promise<string> {
  const { default: sharp } = await import("sharp");
  const greys = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .flatten({ background: WHITE })
    .resize(FINGERPRINT_SIDE_IN_PIXELS, FINGERPRINT_SIDE_IN_PIXELS, { fit: "fill" })
    .toColourspace("b-w")
    .raw()
    .toBuffer();
  const fingerprint = fingerprintFromInk((cell) => {
    let ink = 0;

    for (let line = cell.top; line < cell.bottom; line += 1) {
      const start = line * FINGERPRINT_SIDE_IN_PIXELS;

      for (const grey of greys.subarray(start + cell.left, start + cell.right)) {
        ink += 255 - grey;
      }
    }

    return ink;
  });
  return formatFingerprint(fingerprint);
}
