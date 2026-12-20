import type { PDFDocument, PDFFont, PDFImage, PDFPage } from "@cantoo/pdf-lib";
import { A4_SHEET, SHEET_MARGIN_IN_POINTS } from "./label-sheet";
import type { PickingLine, PickingList } from "./picking-list";

type PdfLib = typeof import("@cantoo/pdf-lib");

const TITLE_SIZE = 20;
const TEXT_SIZE = 10;
const HEADER_SIZE = 9;
const QUANTITY_SIZE = 16;
const PHOTO_SIDE = 46;
const TICK_SIDE = 14;
const ROW_HEIGHT = PHOTO_SIDE + 10;
const HEADER_BLOCK = 78;
const MAX_TITLE_LINES = 2;
const LINE_GAP = 12;

const COLUMN = {
  tick: SHEET_MARGIN_IN_POINTS,
  photo: SHEET_MARGIN_IN_POINTS + TICK_SIDE + 12,
  code: SHEET_MARGIN_IN_POINTS + TICK_SIDE + 12 + PHOTO_SIDE + 12,
  product: SHEET_MARGIN_IN_POINTS + 210,
  quantityRight: A4_SHEET.width - SHEET_MARGIN_IN_POINTS,
} as const;
const CODE_WIDTH = COLUMN.product - COLUMN.code - 10;
const PRODUCT_WIDTH = COLUMN.quantityRight - 50 - COLUMN.product;

/** Rows that fit one sheet under the heading. */
export const PICKING_ROWS_PER_SHEET = Math.floor(
  (A4_SHEET.height - 2 * SHEET_MARGIN_IN_POINTS - HEADER_BLOCK) / ROW_HEIGHT,
);

/**
 * The text as the standard PDF font can print it: a character it lacks (an emoji, a rare
 * symbol) becomes "?", instead of failing the whole file.
 */
export function printableText(text: string, supported: ReadonlySet<number>): string {
  let printable = "";
  for (const character of text.normalize("NFC")) {
    const code = character.codePointAt(0);
    printable += code !== undefined && supported.has(code) ? character : "?";
  }
  return printable;
}

/** The text cut to `maxWidth`, ending in "…" when it did not fit. */
export function fitText(text: string, maxWidth: number, widthOf: (text: string) => number): string {
  if (widthOf(text) <= maxWidth) {
    return text;
  }
  let cut = text;
  while (cut.length > 0 && widthOf(`${cut}…`) > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}…`;
}

/** The text in up to `maxLines` lines of `maxWidth`, the last one cut when it is longer. */
export function wrapText(
  text: string,
  maxWidth: number,
  maxLines: number,
  widthOf: (text: string) => number,
): string[] {
  const words = text.split(/\s+/).filter((word) => word !== "");
  const lines: string[] = [];
  let current = "";
  for (const [index, word] of words.entries()) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (widthOf(candidate) <= maxWidth || current === "") {
      current = candidate;
      continue;
    }
    if (lines.length === maxLines - 1) {
      const rest = `${current} ${words.slice(index).join(" ")}`;
      return [...lines, fitText(rest, maxWidth, widthOf)];
    }
    lines.push(fitText(current, maxWidth, widthOf));
    current = word;
  }
  if (current !== "") {
    lines.push(fitText(current, maxWidth, widthOf));
  }
  return lines;
}

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  supported: ReadonlySet<number>;
}

type Color = ReturnType<PdfLib["rgb"]>;

/** Writes at a point: the page's cursor holds the position, as the library draws from it. */
function writeAt(
  page: PDFPage,
  text: string,
  at: { left: number; bottom: number },
  style: { size: number; font: PDFFont; color?: Color },
) {
  page.moveTo(at.left, at.bottom);
  page.drawText(text, style);
}

/** A horizontal rule from `left` to `right`. */
function ruleAt(
  page: PDFPage,
  at: { left: number; right: number; bottom: number },
  style: { thickness: number; color: Color },
) {
  page.moveTo(at.left, at.bottom);
  page.drawRectangle({ width: at.right - at.left, height: style.thickness, color: style.color });
}

/** An empty square frame: the box to tick, or the photo's frame. */
function frameAt(
  page: PDFPage,
  at: { left: number; bottom: number; side: number },
  style: { borderWidth: number; borderColor: Color },
) {
  page.moveTo(at.left, at.bottom);
  page.drawRectangle({ width: at.side, height: at.side, ...style });
}

function drawHeading(page: PDFPage, list: PickingList, fonts: Fonts, lib: PdfLib) {
  const top = A4_SHEET.height - SHEET_MARGIN_IN_POINTS;
  const left = SHEET_MARGIN_IN_POINTS;
  writeAt(
    page,
    "Lista de separação",
    { left, bottom: top - TITLE_SIZE },
    { size: TITLE_SIZE, font: fonts.bold },
  );
  const parcels = list.parcelCount === 1 ? "1 pacote" : `${list.parcelCount} pacotes`;
  const pieces = list.pieceCount === 1 ? "1 peça" : `${list.pieceCount} peças`;
  writeAt(
    page,
    `${parcels} · ${pieces}. Separe tudo e depois embale na ordem das etiquetas.`,
    { left, bottom: top - TITLE_SIZE - 18 },
    { size: TEXT_SIZE, font: fonts.regular, color: lib.rgb(0.3, 0.3, 0.3) },
  );
  const headerBottom = top - HEADER_BLOCK + 14;
  const header = { size: HEADER_SIZE, font: fonts.bold };
  writeAt(page, "Foto", { left: COLUMN.photo, bottom: headerBottom }, header);
  writeAt(page, "Código", { left: COLUMN.code, bottom: headerBottom }, header);
  writeAt(page, "Produto", { left: COLUMN.product, bottom: headerBottom }, header);
  const quantityHeader = "Qtd.";
  const quantityLeft =
    COLUMN.quantityRight - fonts.bold.widthOfTextAtSize(quantityHeader, HEADER_SIZE);
  writeAt(page, quantityHeader, { left: quantityLeft, bottom: headerBottom }, header);
  ruleAt(
    page,
    { left, right: COLUMN.quantityRight, bottom: headerBottom - 6 },
    { thickness: 1, color: lib.rgb(0, 0, 0) },
  );
  return headerBottom - 6;
}

function drawPhoto(page: PDFPage, photo: PDFImage | undefined, top: number, lib: PdfLib) {
  const bottom = top - 5 - PHOTO_SIDE;
  frameAt(
    page,
    { left: COLUMN.photo, bottom, side: PHOTO_SIDE },
    { borderWidth: 0.6, borderColor: lib.rgb(0.8, 0.8, 0.8) },
  );
  if (photo === undefined) {
    return;
  }
  const scaled = photo.scaleToFit(PHOTO_SIDE - 2, PHOTO_SIDE - 2);
  page.moveTo(
    COLUMN.photo + (PHOTO_SIDE - scaled.width) / 2,
    bottom + (PHOTO_SIDE - scaled.height) / 2,
  );
  page.drawImage(photo, { width: scaled.width, height: scaled.height });
}

function drawTitle(page: PDFPage, title: string, middle: number, fonts: Fonts) {
  const size = TEXT_SIZE + 1;
  const titleLines = wrapText(
    printableText(title, fonts.supported),
    PRODUCT_WIDTH,
    MAX_TITLE_LINES,
    (text) => fonts.regular.widthOfTextAtSize(text, size),
  );
  const firstBottom = middle - 4 + ((titleLines.length - 1) * LINE_GAP) / 2;
  for (const [index, text] of titleLines.entries()) {
    writeAt(
      page,
      text,
      { left: COLUMN.product, bottom: firstBottom - index * LINE_GAP },
      { size, font: fonts.regular },
    );
  }
}

function drawLine(
  page: PDFPage,
  line: PickingLine,
  top: number,
  context: { fonts: Fonts; photo: PDFImage | undefined; lib: PdfLib },
) {
  const { fonts, lib } = context;
  const middle = top - ROW_HEIGHT / 2;
  frameAt(
    page,
    { left: COLUMN.tick, bottom: middle - TICK_SIDE / 2, side: TICK_SIDE },
    { borderWidth: 1, borderColor: lib.rgb(0, 0, 0) },
  );
  drawPhoto(page, context.photo, top, lib);
  const code = fitText(
    printableText(line.sku === "" ? "—" : line.sku, fonts.supported),
    CODE_WIDTH,
    (text) => fonts.regular.widthOfTextAtSize(text, TEXT_SIZE),
  );
  writeAt(
    page,
    code,
    { left: COLUMN.code, bottom: middle - 4 },
    { size: TEXT_SIZE, font: fonts.regular },
  );
  drawTitle(page, line.title, middle, fonts);
  const quantity = String(line.quantity);
  const quantityLeft = COLUMN.quantityRight - fonts.bold.widthOfTextAtSize(quantity, QUANTITY_SIZE);
  writeAt(
    page,
    quantity,
    { left: quantityLeft, bottom: middle - 6 },
    { size: QUANTITY_SIZE, font: fonts.bold },
  );
  ruleAt(
    page,
    { left: SHEET_MARGIN_IN_POINTS, right: COLUMN.quantityRight, bottom: top - ROW_HEIGHT },
    { thickness: 0.4, color: lib.rgb(0.6, 0.6, 0.6) },
  );
}

/**
 * Adds the picking list as the first sheets of the label file: a box to tick, the photo, the
 * code, the product and how many, one product per row, as many sheets as it takes.
 */
export async function addPickingListSheets(
  document: PDFDocument,
  list: PickingList,
  photos: ReadonlyMap<string, Uint8Array>,
  lib: PdfLib,
): Promise<void> {
  const regular = await document.embedFont(lib.StandardFonts.Helvetica);
  const bold = await document.embedFont(lib.StandardFonts.HelveticaBold);
  const fonts: Fonts = { regular, bold, supported: new Set(regular.getCharacterSet()) };
  const embedded = new Map<string, PDFImage>();
  for (const [url, jpeg] of photos) {
    embedded.set(url, await document.embedJpg(jpeg));
  }
  for (let start = 0; start < list.lines.length; start += PICKING_ROWS_PER_SHEET) {
    const page = document.addPage([A4_SHEET.width, A4_SHEET.height]);
    let top = drawHeading(page, list, fonts, lib);
    for (const line of list.lines.slice(start, start + PICKING_ROWS_PER_SHEET)) {
      const photo = line.imageUrl === null ? undefined : embedded.get(line.imageUrl);
      drawLine(page, line, top, { fonts, photo, lib });
      top -= ROW_HEIGHT;
    }
  }
}
