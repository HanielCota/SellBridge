import { isA4Sheet } from "./label-sheet";

/** One piece of text on a PDF page, in PDF points from the page's bottom-left corner. */
export interface PageTextItem {
  text: string;
  left: number;
  bottom: number;
  width: number;
  height: number;
}

/** The leftmost and rightmost ink of one row of a page, in PDF points. */
export interface InkSpan {
  left: number;
  right: number;
}

/**
 * What is drawn on a page (text, logo, QR codes, barcode, borders), row by row from its bottom
 * edge, each row `rowHeight` points tall; null for a blank row.
 */
export interface PageInk {
  rowHeight: number;
  rows: readonly (InkSpan | null)[];
}

export interface PageText {
  width: number;
  height: number;
  items: readonly PageTextItem[];
  /** Read only for a sheet a label is cut out of: without it, that sheet prints as it came. */
  ink?: PageInk;
}

/** A rectangle on a page, in PDF points from its bottom-left corner. */
export interface PageBox {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

/** One sheet of the output: a label cut out of its page, or a page kept whole. */
export type ShopeeSheet =
  { kind: "label"; pageIndex: number; box: PageBox } | { kind: "page"; pageIndex: number };

const POINTS_PER_MM = 72 / 25.4;
/** Room kept around what a label draws, so no printer cuts its edge. */
const LABEL_PADDING = 1.5 * POINTS_PER_MM;
/** The blank stretch between two labels of a sheet is at least this tall; less is no gap. */
const MIN_GAP_BETWEEN_LABELS = 2 * POINTS_PER_MM;
/** A sheet holds two labels at most (one above the other); more means a layout not known here. */
const MAX_LABELS_PER_PAGE = 2;
const LABEL_BANNER = "DESTINATÁRIO";
const DACE_NUMBER = /N\.?\s*º\s*(\d{5,})/u;

function normalized(text: string): string {
  return text.normalize("NFC").trim().toUpperCase();
}

function isBanner(item: PageTextItem): boolean {
  return normalized(item.text) === LABEL_BANNER;
}

/** Whether a label may be cut out of the page: an A4 sheet with a label on it. */
export function needsPageInk(page: PageText): boolean {
  return isA4Sheet(page) && page.items.some(isBanner);
}

/** The page's text in reading order (top to bottom, left to right), one string. */
function readingText(items: readonly PageTextItem[]): string {
  return items
    .toSorted((first, second) => second.bottom - first.bottom || first.left - second.left)
    .map((item) => item.text)
    .join(" ");
}

function daceNumber(items: readonly PageTextItem[]): string | null {
  return DACE_NUMBER.exec(readingText(items))?.[1] ?? null;
}

interface FoundLabel {
  pageIndex: number;
  box: PageBox;
  daceNumber: string | null;
}

/** The text of the page between two heights, the band one label takes. */
function itemsBetween(items: readonly PageTextItem[], low: number, high: number) {
  return items.filter((item) => item.bottom >= low && item.bottom + item.height <= high);
}

interface BlankRun {
  bottom: number;
  top: number;
}

/** The runs of blank rows between two heights, each at least as tall as a gap between labels. */
function blankRuns(ink: PageInk, low: number, high: number): BlankRun[] {
  const first = Math.max(0, Math.ceil(low / ink.rowHeight));
  const last = Math.min(ink.rows.length, Math.floor(high / ink.rowHeight));
  const runs: BlankRun[] = [];
  let start: number | null = null;
  for (let row = first; row <= last; row += 1) {
    if (row < last && ink.rows[row] === null) {
      start ??= row;
      continue;
    }
    if (start !== null && (row - start) * ink.rowHeight >= MIN_GAP_BETWEEN_LABELS) {
      runs.push({ bottom: start * ink.rowHeight, top: row * ink.rowHeight });
    }
    start = null;
  }
  return runs;
}

function distanceTo(run: BlankRun, height: number): number {
  return Math.max(0, run.bottom - height, height - run.top);
}

/**
 * The height between two labels, in the middle of the blank between them; null without one.
 * Shopee stacks two labels on a sheet, so they meet at its middle: the blank nearest it is the
 * gap, never a blank inside a label.
 */
function gapBetween(
  page: PageText,
  ink: PageInk,
  labels: { lower: PageTextItem; upper: PageTextItem },
): number | null {
  const middle = page.height / 2;
  const [nearest] = blankRuns(
    ink,
    labels.lower.bottom + labels.lower.height,
    labels.upper.bottom,
  ).toSorted((first, second) => distanceTo(first, middle) - distanceTo(second, middle));
  return nearest === undefined ? null : (nearest.bottom + nearest.top) / 2;
}

/** Everything drawn between two heights, as one box; null when nothing is. */
function inkBox(ink: PageInk, low: number, high: number): PageBox | null {
  const drawn = ink.rows.flatMap((span, row) => {
    const bottom = row * ink.rowHeight;
    const middle = bottom + ink.rowHeight / 2;
    if (span === null || middle < low || middle > high) {
      return [];
    }
    return [{ ...span, bottom }];
  });
  if (drawn.length === 0) {
    return null;
  }
  return {
    left: Math.min(...drawn.map((row) => row.left)),
    right: Math.max(...drawn.map((row) => row.right)),
    bottom: Math.min(...drawn.map((row) => row.bottom)),
    top: Math.max(...drawn.map((row) => row.bottom)) + ink.rowHeight,
  };
}

/** The label's box: all it draws and all its text, with a little room, inside its band. */
function labelBox(
  page: PageText,
  band: { ink: PageBox; items: readonly PageTextItem[]; low: number; high: number },
): PageBox {
  const { ink, items, low, high } = band;
  return {
    left: Math.max(0, Math.min(ink.left, ...items.map((item) => item.left)) - LABEL_PADDING),
    right: Math.min(
      page.width,
      Math.max(ink.right, ...items.map((item) => item.left + item.width)) + LABEL_PADDING,
    ),
    bottom: Math.max(
      low,
      Math.min(ink.bottom, ...items.map((item) => item.bottom)) - LABEL_PADDING,
    ),
    top: Math.min(
      high,
      Math.max(ink.top, ...items.map((item) => item.bottom + item.height)) + LABEL_PADDING,
    ),
  };
}

/**
 * The heights that split a sheet into its labels, top to bottom: the page's top, the middle of
 * the blank between each two labels, the page's bottom. Null when two labels touch.
 */
function labelBands(page: PageText, ink: PageInk, banners: readonly PageTextItem[]) {
  const bounds = [page.height];
  for (const [index, upper] of banners.entries()) {
    const lower = banners[index + 1];
    if (lower === undefined) {
      continue;
    }
    const gap = gapBetween(page, ink, { lower, upper });
    if (gap === null) {
      return null;
    }
    bounds.push(gap);
  }
  bounds.push(0);
  return bounds;
}

/**
 * Each label of a label page. An A4 sheet is cut along the blank between its labels, each one
 * kept whole by what the page draws (logo, QR codes, barcode, border), not only by its text.
 */
function labelsOnPage(page: PageText, pageIndex: number): FoundLabel[] | null {
  const banners = page.items
    .filter(isBanner)
    .toSorted((first, second) => second.bottom - first.bottom);
  if (banners.length === 0 || banners.length > MAX_LABELS_PER_PAGE) {
    return null;
  }
  // Shopee also sends each label on a page of its own size (10.5 × 14.8 cm): it is the label, kept whole.
  if (banners.length === 1 && !isA4Sheet(page)) {
    const box = { left: 0, bottom: 0, right: page.width, top: page.height };
    return [{ pageIndex, box, daceNumber: daceNumber(page.items) }];
  }
  // Without what the page draws, a cut could trim a QR code: the sheet prints as it came.
  if (page.ink === undefined) {
    return null;
  }
  const bounds = labelBands(page, page.ink, banners);
  if (bounds === null) {
    return null;
  }
  const labels: FoundLabel[] = [];
  for (const index of banners.keys()) {
    const high = bounds[index] ?? page.height;
    const low = bounds[index + 1] ?? 0;
    const ink = inkBox(page.ink, low, high);
    if (ink === null) {
      return null;
    }
    const items = itemsBetween(page.items, low, high);
    const box = labelBox(page, { ink, items, low, high });
    labels.push({ pageIndex, box, daceNumber: daceNumber(items) });
  }
  return labels;
}

/**
 * How to print Shopee's A4 file one label per sheet: each label cut out of its page (Shopee puts
 * two on a sheet, one above the other), followed by the page of its DACE, the content declaration,
 * matched by the DACE number the label carries. Pages that are not labels and match no label keep
 * their place at the end.
 *
 * Null when the file is not laid out as expected (no label found, too many on a page, a label
 * without its declaration number, an A4 sheet whose drawing was not read or whose labels have
 * no blank between them): it then prints as Shopee sent it, never cut by a guess.
 */
export function shopeeSheets(pages: readonly PageText[]): ShopeeSheet[] | null {
  const labels: FoundLabel[] = [];
  const otherPages: number[] = [];
  for (const [pageIndex, page] of pages.entries()) {
    if (!page.items.some(isBanner)) {
      otherPages.push(pageIndex);
      continue;
    }
    const found = labelsOnPage(page, pageIndex);
    if (found === null) {
      return null;
    }
    labels.push(...found);
  }
  if (labels.length === 0 || labels.some((label) => label.daceNumber === null)) {
    return null;
  }
  const declarationPage = new Map<string, number>();
  for (const pageIndex of otherPages) {
    const number = daceNumber(pages[pageIndex]?.items ?? []);
    if (number !== null && !declarationPage.has(number)) {
      declarationPage.set(number, pageIndex);
    }
  }
  const used = new Set<number>();
  const sheets: ShopeeSheet[] = [];
  for (const label of labels) {
    sheets.push({ kind: "label", pageIndex: label.pageIndex, box: label.box });
    const declaration = declarationPage.get(label.daceNumber ?? "");
    if (declaration !== undefined && !used.has(declaration)) {
      used.add(declaration);
      sheets.push({ kind: "page", pageIndex: declaration });
    }
  }
  for (const pageIndex of otherPages) {
    if (!used.has(pageIndex)) {
      sheets.push({ kind: "page", pageIndex });
    }
  }
  return sheets;
}
