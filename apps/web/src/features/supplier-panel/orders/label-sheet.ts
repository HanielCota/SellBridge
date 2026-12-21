const POINTS_PER_MM = 72 / 25.4;

/** A4 portrait, in PDF points: every sheet of the label file is one. */
export const A4_SHEET = { width: 210 * POINTS_PER_MM, height: 297 * POINTS_PER_MM } as const;

/** Room left around a label grown to the sheet, so no printer cuts its edge. */
export const SHEET_MARGIN_IN_POINTS = 12 * POINTS_PER_MM;

/** A page within 2% of A4 already is a sheet: Shopee's comes this way and is kept as it came. */
const A4_TOLERANCE = 0.02;

export interface PageSize {
  width: number;
  height: number;
}

export interface Placement {
  left: number;
  bottom: number;
  width: number;
  height: number;
}

function near(value: number, target: number): boolean {
  return Math.abs(value - target) <= target * A4_TOLERANCE;
}

export function isA4Sheet(page: PageSize): boolean {
  return near(page.width, A4_SHEET.width) && near(page.height, A4_SHEET.height);
}

/**
 * Where a label page sits on an A4 sheet: as large as the sheet allows inside the margin, its
 * shape kept, centred. A 10 × 15 cm Mercado Livre label grows to about 18 × 27 cm.
 *
 * @throws {Error} When the page has no area (a broken file).
 */
export function fitOnSheet(page: PageSize): Placement {
  if (
    !Number.isFinite(page.width) ||
    !Number.isFinite(page.height) ||
    page.width <= 0 ||
    page.height <= 0
  ) {
    throw new Error(`Label page has no area: ${page.width} x ${page.height}`);
  }
  const room = {
    width: A4_SHEET.width - 2 * SHEET_MARGIN_IN_POINTS,
    height: A4_SHEET.height - 2 * SHEET_MARGIN_IN_POINTS,
  };
  const scale = Math.min(room.width / page.width, room.height / page.height);
  const width = page.width * scale;
  const height = page.height * scale;
  return {
    left: (A4_SHEET.width - width) / 2,
    bottom: (A4_SHEET.height - height) / 2,
    width,
    height,
  };
}
