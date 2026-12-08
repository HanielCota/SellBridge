const FINGERPRINT_SIDE_IN_PIXELS = 32;
const MAX_BYTE_VALUE = 255;
// Same guard as the Shopee conversion: a tiny file can declare a huge canvas.
const MAX_INPUT_PIXELS = 25_000_000;
const WHITE = "#ffffff";
/** How far from pure white a border pixel may be and still be trimmed away. */
const WHITE_BORDER_TOLERANCE = 20;

type Sharp = (typeof import("sharp"))["default"];

async function withoutWhiteBorder(sharp: Sharp, bytes: Uint8Array): Promise<Buffer> {
  const flat = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .flatten({ background: WHITE })
    .toBuffer();

  try {
    return await sharp(flat)
      .trim({ background: WHITE, threshold: WHITE_BORDER_TOLERANCE })
      .toBuffer();
  } catch {
    // An image that is all one colour has nothing to trim: compare it as it is.
    return flat;
  }
}

/** The photo without its white border, as a small grey square: what the eye sees at a glance. */
async function fingerprint(bytes: Uint8Array): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const trimmed = await withoutWhiteBorder(sharp, bytes);
  return sharp(trimmed)
    .resize(FINGERPRINT_SIDE_IN_PIXELS, FINGERPRINT_SIDE_IN_PIXELS, {
      fit: "contain",
      background: WHITE,
    })
    .flatten({ background: WHITE })
    .toColourspace("b-w")
    .raw()
    .toBuffer();
}

/**
 * How different two product photos look, ignoring white borders and size: 0 for the same picture,
 * up to 1 for opposite pictures. Used to tell whether an AI photo still repeats the supplier's.
 *
 * @throws Error when either image cannot be decoded.
 */
export async function photoDifference(first: Uint8Array, second: Uint8Array): Promise<number> {
  const [left, right] = await Promise.all([fingerprint(first), fingerprint(second)]);

  if (left.length !== right.length || left.length === 0) {
    throw new Error(`photo fingerprints differ in size: ${left.length} and ${right.length}`);
  }

  let total = 0;
  for (const [index, value] of left.entries()) {
    total += Math.abs(value - (right[index] ?? value));
  }

  return total / (left.length * MAX_BYTE_VALUE);
}
