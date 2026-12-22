import { AppError, validationError } from "@sellbridge/shared/errors";
import { MAX_IMAGE_PIXELS } from "@sellbridge/shared/file-signature";
import { type CoverFraming, MIN_COVER_SIDE_IN_PIXELS, squareOf } from "./cover-framing";

const MAX_COVER_SIDE_IN_PIXELS = 1600;
/** Keeps a 3x zoom sharp at the final size without holding a 50 megapixel photo in memory. */
const MAX_WORKING_SIDE_IN_PIXELS = 4800;
const WHITE = "#ffffff";
const JPEG_QUALITY = 88;

/** An axis of the square: the photo's pixels inside it, and the white before and after them. */
function axisOf(start: number, side: number, photoLength: number, outputSide: number) {
  const from = Math.max(0, Math.round(start));
  const to = Math.min(photoLength, Math.round(start + side));

  if (to <= from) {
    throw validationError("O produto ficou fora da foto. Ajuste a foto de novo.");
  }

  const scale = outputSide / side;
  const length = Math.min(outputSide, Math.max(1, Math.round((to - from) * scale)));
  const before = Math.min(outputSide - length, Math.max(0, Math.round((from - start) * scale)));
  return { from, taken: to - from, length, before, after: outputSide - length - before };
}

/** The photo turned the right way up, on white, small enough to work with; no metadata is kept. */
export async function uprightPhoto(bytes: Uint8Array) {
  const { default: sharp } = await import("sharp");
  const photo = await sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS })
    .rotate()
    .resize(MAX_WORKING_SIDE_IN_PIXELS, MAX_WORKING_SIDE_IN_PIXELS, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .flatten({ background: WHITE })
    .jpeg({ quality: 95 })
    .toBuffer({ resolveWithObject: true })
    .catch((error: unknown) => {
      throw new AppError(
        "VALIDATION",
        "Não conseguimos abrir essa foto. Escolha uma foto em JPG ou PNG.",
        { cause: error },
      );
    });
  const { width, height } = photo.info;

  if (Math.min(width, height) < MIN_COVER_SIDE_IN_PIXELS) {
    throw validationError(
      `Essa foto é pequena demais (${width} × ${height}). Escolha uma com pelo menos ${MIN_COVER_SIDE_IN_PIXELS} × ${MIN_COVER_SIDE_IN_PIXELS}.`,
    );
  }

  return { bytes: photo.data, width, height };
}

/**
 * The square JPEG that goes out as the listing's cover, framed as the reseller left it.
 *
 * @throws AppError (validation) when the framing leaves the photo out of the square.
 */
export async function squareCover(
  photo: Awaited<ReturnType<typeof uprightPhoto>>,
  framing: CoverFraming,
): Promise<Buffer> {
  const { left, top, side } = squareOf(photo, framing);
  const outputSide = Math.min(MAX_COVER_SIDE_IN_PIXELS, Math.round(side));
  const across = axisOf(left, side, photo.width, outputSide);
  const down = axisOf(top, side, photo.height, outputSide);
  const { default: sharp } = await import("sharp");
  return sharp(photo.bytes)
    .extract({ left: across.from, top: down.from, width: across.taken, height: down.taken })
    .resize(across.length, down.length, { fit: "fill" })
    .extend({
      left: across.before,
      right: across.after,
      top: down.before,
      bottom: down.after,
      background: WHITE,
    })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
}
