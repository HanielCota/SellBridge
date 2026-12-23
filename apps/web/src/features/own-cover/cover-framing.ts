import { z } from "zod";

/** Mercado Livre refuses a photo smaller than this on either side. */
export const MIN_COVER_SIDE_IN_PIXELS = 500;
const MAX_ZOOM = 3;

/**
 * How a photo sits in the square cover. Zoom 1 fits the whole photo, with white margins; the
 * offsets say how far its centre is from the square's centre, as a share of the square's side.
 */
export const coverFramingSchema = z.object({
  zoom: z.coerce.number().min(1).max(MAX_ZOOM),
  offsetX: z.coerce.number().min(-MAX_ZOOM).max(MAX_ZOOM),
  offsetY: z.coerce.number().min(-MAX_ZOOM).max(MAX_ZOOM),
});
export type CoverFraming = z.infer<typeof coverFramingSchema>;

export const WHOLE_PHOTO: CoverFraming = { zoom: 1, offsetX: 0, offsetY: 0 };

interface PhotoSize {
  readonly width: number;
  readonly height: number;
}

/** How close the photo can get before the marketplaces would refuse what is left of it. */
export function maxZoomFor({ width, height }: PhotoSize): number {
  const zoom = Math.max(width, height) / MIN_COVER_SIDE_IN_PIXELS;
  return Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(1, zoom)) : 1;
}

/** The square to cut, in the photo's pixels; it passes the photo's edges where margins go. */
export function squareOf(size: PhotoSize, framing: CoverFraming) {
  const side = Math.max(size.width, size.height) / Math.min(framing.zoom, maxZoomFor(size));
  return {
    left: size.width / 2 - framing.offsetX * side - side / 2,
    top: size.height / 2 - framing.offsetY * side - side / 2,
    side,
  };
}
