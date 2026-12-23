import {
  coverFingerprint,
  FINGERPRINT_SIDE_IN_PIXELS,
  fingerprintDistance,
  fingerprintFromInk,
  type ParsedFingerprint,
  parseFingerprint,
} from "./cover-fingerprint.ts";
import { type InkMap, inkMap } from "./ink-map.ts";

const WHITE = "#ffffff";
/** The AI's white comes out at 253 or 254; a shadow is kept until it fades to this. */
const WHITE_TOLERANCE = 8;
const WHITEST = 255;
/** Turns the faintest shadow kept into pure white, so no edge shows around the moved product. */
const WHITE_GAIN = WHITEST / (WHITEST - WHITE_TOLERANCE);
const MAX_INPUT_PIXELS = 25_000_000;
/** Longest side of the product over the photo; Shopee asks for more than half of the picture. */
const SIZES = [0.94, 0.89, 0.84, 0.79, 0.74] as const;
/** Where the product stands between its two limits, across and down. */
const SPOTS = [0, 0.25, 0.5, 0.75, 1] as const;
const MARGIN = 0.03;
/** Farther from the middle the product starts to look misplaced. */
const MAX_SHIFT = 0.1;
/** Enlarging the product more than this makes it look blurred. */
const MAX_ENLARGEMENT = 1.2;

type Sharp = (typeof import("sharp"))["default"];

interface Cutout {
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

interface Placement {
  readonly size: number;
  readonly across: number;
  readonly down: number;
}

export interface PlacedCover {
  readonly image: Buffer;
  readonly fingerprint: string;
  /** Bits that differ from the closest known cover; null when there is none to compare. */
  readonly nearestDistance: number | null;
}

/**
 * The product without the white around it, or null when it cannot be moved: the photo is one
 * colour, its background is not white, or the product or its shadow is cut by the frame.
 */
async function movableProduct(sharp: Sharp, photo: Buffer, side: number): Promise<Cutout | null> {
  try {
    const { data, info } = await sharp(photo)
      .trim({ background: WHITE, threshold: WHITE_TOLERANCE })
      .png()
      .toBuffer({ resolveWithObject: true });
    const left = -(info.trimOffsetLeft ?? 0);
    const top = -(info.trimOffsetTop ?? 0);
    const cutByFrame =
      left <= 0 || top <= 0 || left + info.width >= side || top + info.height >= side;

    if (cutByFrame) {
      return null;
    }

    const bytes = await sharp(data).linear(WHITE_GAIN, 0).png().toBuffer();
    return { bytes, width: info.width, height: info.height };
  } catch {
    // sharp refuses to trim a photo that is all one colour.
    return null;
  }
}

/** Every size and position, starting at a different one for each seed. */
function placements(product: Cutout, side: number, seed: number): Placement[] {
  const longest = Math.max(product.width, product.height) / side;
  const sharpEnough = SIZES.filter((size) => size / longest <= MAX_ENLARGEMENT);
  const sizes = sharpEnough.length === 0 ? [longest] : sharpEnough;
  const all = sizes.flatMap((size) =>
    SPOTS.flatMap((across) => SPOTS.map((down) => ({ size, across, down }))),
  );
  const start = seed % all.length;
  return [...all.slice(start), ...all.slice(0, start)];
}

function offset(spot: number, free: number, side: number): number {
  const reach = Math.max(0, Math.min(free / 2 - side * MARGIN, side * MAX_SHIFT));
  return Math.round(free / 2 + (spot * 2 - 1) * reach);
}

async function drawn(sharp: Sharp, product: Cutout, placement: Placement, side: number) {
  const box = Math.round(side * placement.size);
  const { data, info } = await sharp(product.bytes)
    .resize(box, box, { fit: "inside" })
    .png()
    .toBuffer({ resolveWithObject: true });
  return sharp({ create: { width: side, height: side, channels: 3, background: WHITE } })
    .composite([
      {
        input: data,
        left: offset(placement.across, side - info.width, side),
        top: offset(placement.down, side - info.height, side),
      },
    ])
    .removeAlpha()
    .png()
    .toBuffer();
}

function nearestDistance(
  fingerprint: ParsedFingerprint,
  others: readonly ParsedFingerprint[],
): number | null {
  let nearest: number | null = null;

  for (const other of others) {
    const distance = fingerprintDistance(fingerprint, other);
    nearest = nearest === null ? distance : Math.min(nearest, distance);
  }

  return nearest;
}

/** The fingerprint the photo would have with the product there, without drawing it. */
function placedFingerprint(product: InkMap, { across, down }: Placement): ParsedFingerprint {
  const side = FINGERPRINT_SIDE_IN_PIXELS;
  const left = offset(across, side - product.width, side);
  const top = offset(down, side - product.height, side);
  return fingerprintFromInk((cell) =>
    product.inkIn({
      left: cell.left - left,
      top: cell.top - top,
      right: cell.right - left,
      bottom: cell.bottom - top,
    }),
  );
}

async function farthestPlacement(
  product: Cutout,
  options: readonly Placement[],
  others: readonly ParsedFingerprint[],
): Promise<Placement | undefined> {
  if (others.length === 0) {
    return options[0];
  }

  const sizes = [...new Set(options.map(({ size }) => size))];
  const maps = new Map(
    await Promise.all(
      sizes.map(async (size): Promise<[number, InkMap]> => [
        size,
        await inkMap(product.bytes, Math.round(FINGERPRINT_SIDE_IN_PIXELS * size)),
      ]),
    ),
  );
  const scored = options.flatMap((placement) => {
    const map = maps.get(placement.size);
    return map === undefined
      ? []
      : [{ placement, distance: nearestDistance(placedFingerprint(map, placement), others) ?? 0 }];
  });
  return scored.toSorted((left, right) => right.distance - left.distance)[0]?.placement;
}

/**
 * Redraws a product photo made on white with the product in the size and position least like the
 * covers other resellers already have. The product itself is only resized, never repainted. A
 * photo whose product touches the frame, or not on white, comes back as it is.
 *
 * @param known - Fingerprints of the covers already accepted for the product.
 * @param seed - Non-negative integer; different seeds start from different placements.
 * @throws When the bytes are not an image sharp can read, or a fingerprint is malformed.
 */
export async function placedUnlike(
  bytes: Uint8Array,
  known: readonly string[],
  seed: number,
): Promise<PlacedCover> {
  const { default: sharp } = await import("sharp");
  const others = known.map(parseFingerprint);
  const { data: photo, info } = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .flatten({ background: WHITE })
    .png()
    .toBuffer({ resolveWithObject: true });
  const product =
    info.width === info.height ? await movableProduct(sharp, photo, info.width) : null;
  const placement =
    product === null
      ? undefined
      : await farthestPlacement(product, placements(product, info.width, seed), others);
  const image =
    product === null || placement === undefined
      ? photo
      : await drawn(sharp, product, placement, info.width);
  const fingerprint = await coverFingerprint(image);
  return {
    image,
    fingerprint,
    nearestDistance: nearestDistance(parseFingerprint(fingerprint), others),
  };
}
