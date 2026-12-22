import type { GridCell } from "./cover-fingerprint.ts";

const WHITE = "#ffffff";

/** How dark any rectangle of a small picture is, answered without reading its pixels again. */
export interface InkMap {
  readonly width: number;
  readonly height: number;
  /** Total ink inside the rectangle; the parts outside the picture count as white. */
  readonly inkIn: (area: GridCell) => number;
}

function clamp(value: number, max: number): number {
  return Math.min(Math.max(value, 0), max);
}

/** Running totals (a summed-area table) of a picture shrunk to fit a `side` pixels square. */
export async function inkMap(picture: Uint8Array, side: number): Promise<InkMap> {
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(picture)
    .flatten({ background: WHITE })
    .resize(side, side, { fit: "inside" })
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const stride = width + 1;
  const totals = new Float64Array(stride * (height + 1));

  for (let row = 0; row < height; row += 1) {
    let rowInk = 0;

    for (let column = 0; column < width; column += 1) {
      rowInk += 255 - (data[row * width + column] ?? 255);
      totals[(row + 1) * stride + column + 1] = (totals[row * stride + column + 1] ?? 0) + rowInk;
    }
  }

  const totalAt = (column: number, row: number) =>
    totals[clamp(row, height) * stride + clamp(column, width)] ?? 0;
  return {
    width,
    height,
    inkIn: ({ left, top, right, bottom }) =>
      totalAt(right, bottom) - totalAt(left, bottom) - totalAt(right, top) + totalAt(left, top),
  };
}
