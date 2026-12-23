import type { PDFDocument, PDFEmbeddedPage, PDFPage } from "@cantoo/pdf-lib";
import { logger } from "@sellbridge/shared/logger";
import type { LabelFile } from "./batch-labels";
import { A4_SHEET, fitOnSheet, isA4Sheet } from "./label-sheet";
import type { PickingList } from "./picking-list";
import { addPickingListSheets } from "./picking-list-pdf";
import { type PageBox, type PageText, type ShopeeSheet, shopeeSheets } from "./shopee-label-layout";

function bytesOf(file: LabelFile): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(file.contentBase64), (character) => character.charCodeAt(0));
}

export interface LabelPdfInput {
  files: readonly LabelFile[];
  /** The products to separate, printed first; null leaves the list out. */
  picking: PickingList | null;
  /** Product photos as JPEG, by image link; a product without one gets an empty frame. */
  photos: ReadonlyMap<string, Uint8Array>;
  /**
   * Reads the text of each page, to find where each Shopee label sits on its sheet. Without it,
   * Shopee's sheets print as they came.
   */
  readPageText?: (bytes: Uint8Array) => Promise<PageText[]>;
}

/**
 * The batch as one A4 file: the picking list, then every label in the order of `files`, each on
 * a sheet of its own. Shopee's sheets (two labels each) are cut so each label fills a sheet, with
 * its content declaration on the next one; a Mercado Livre label (10 × 15 cm) grows to fill the
 * sheet, its shape kept. The PDF library loads only here, when labels print, so the order list
 * never carries it.
 *
 * @throws {Error} When there is no label file, or one is not a PDF the library can read.
 */
export async function mergeLabelPdfs(input: LabelPdfInput): Promise<Uint8Array<ArrayBuffer>> {
  if (input.files.length === 0) {
    throw new Error("No label PDF to merge");
  }
  const lib = await import("@cantoo/pdf-lib");
  const merged = await lib.PDFDocument.create();
  if (input.picking !== null && input.picking.lines.length > 0) {
    await addPickingListSheets(merged, input.picking, input.photos, lib);
  }
  for (const file of input.files) {
    const bytes = bytesOf(file);
    if (file.sentForOrder !== null) {
      await addSentLabel(merged, bytes, file.sentForOrder, lib);
      continue;
    }
    const source = await lib.PDFDocument.load(bytes);
    // A turned page is read and cut in a space the library does not turn back: it prints whole.
    const sheets = source.getPages().some(isTurned)
      ? null
      : await shopeeLayout(file, bytes, input.readPageText);
    if (sheets === null) {
      await addWholePages(merged, source);
      continue;
    }
    await addShopeeSheets(merged, source, sheets);
  }
  return await merged.save();
}

async function addWholePages(merged: PDFDocument, source: PDFDocument): Promise<void> {
  for (const [index, sourcePage] of source.getPages().entries()) {
    await addLabelSheet(merged, source, index, sourcePage);
  }
}

/**
 * A file the reseller sent, prepared apart first: one the library cannot read becomes a sheet that
 * says so, and never takes the other orders' labels down with it.
 */
async function addSentLabel(
  merged: PDFDocument,
  bytes: Uint8Array,
  orderNumber: string,
  lib: typeof import("@cantoo/pdf-lib"),
): Promise<void> {
  try {
    const prepared = await lib.PDFDocument.create();
    await addWholePages(prepared, await lib.PDFDocument.load(bytes));
    const readable = await lib.PDFDocument.load(await prepared.save());
    for (const page of await merged.copyPages(readable, readable.getPageIndices())) {
      merged.addPage(page);
    }
  } catch (error) {
    logger.warn("supplier_labels.sent_label_unread", { error });
    await addUnreadableSheet(merged, orderNumber, lib);
  }
}

const NOTE_MARGIN = 60;
const NOTE_SIZE = 16;

async function addUnreadableSheet(
  merged: PDFDocument,
  orderNumber: string,
  lib: typeof import("@cantoo/pdf-lib"),
): Promise<void> {
  const font = await merged.embedFont(lib.StandardFonts.Helvetica);
  const page = merged.addPage([A4_SHEET.width, A4_SHEET.height]);
  // The standard font has no glyph for every character a typed number may hold.
  page.moveTo(NOTE_MARGIN, A4_SHEET.height - NOTE_MARGIN * 2);
  const printableNumber = orderNumber.replace(/[^\x20-\x7e]/g, "");
  page.drawText(
    `A etiqueta do pedido ${printableNumber} não abriu.\nPeça ao revendedor para trocar a etiqueta na página do pedido.`,
    {
      size: NOTE_SIZE,
      lineHeight: NOTE_SIZE * 2,
      maxWidth: A4_SHEET.width - NOTE_MARGIN * 2,
      font,
    },
  );
}

/** Where each label sits on Shopee's sheets; null for Mercado Livre or a layout not recognised. */
async function shopeeLayout(
  file: LabelFile,
  bytes: Uint8Array,
  readPageText: LabelPdfInput["readPageText"],
): Promise<ShopeeSheet[] | null> {
  // Mercado Livre's file names no carrier; only Shopee's labels share a sheet.
  if (file.carrier === null || readPageText === undefined) {
    return null;
  }
  try {
    return shopeeSheets(await readPageText(bytes.slice()));
  } catch (error) {
    // A sheet whose text cannot be read prints as Shopee sent it: still a label, never lost.
    logger.warn("supplier_labels.shopee_layout_unread", { carrier: file.carrier, error });
    return null;
  }
}

async function addShopeeSheets(
  merged: PDFDocument,
  source: PDFDocument,
  sheets: readonly ShopeeSheet[],
): Promise<void> {
  const pages = source.getPages();
  for (const sheet of sheets) {
    const sourcePage = pages[sheet.pageIndex];
    if (sourcePage === undefined) {
      throw new Error(`Shopee layout names page ${sheet.pageIndex}, outside the file`);
    }
    if (sheet.kind === "page") {
      await addLabelSheet(merged, source, sheet.pageIndex, sourcePage);
      continue;
    }
    const embedded = await merged.embedPage(sourcePage, inPageSpace(sourcePage, sheet.box));
    placeOnSheet(merged, embedded);
  }
}

/**
 * The label's box in the page's own space. The layout measures from the corner of the visible
 * page (where the PDF reader starts), which is not always the origin the library cuts from.
 */
function inPageSpace(page: PDFPage, box: PageBox): PageBox {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const left = Math.max(media.x, crop.x);
  const bottom = Math.max(media.y, crop.y);
  return {
    left: box.left + left,
    bottom: box.bottom + bottom,
    right: box.right + left,
    top: box.top + bottom,
  };
}

function placeOnSheet(merged: PDFDocument, embedded: PDFEmbeddedPage): void {
  const placement = fitOnSheet(embedded);
  const page = merged.addPage([A4_SHEET.width, A4_SHEET.height]);
  page.moveTo(placement.left, placement.bottom);
  page.drawPage(embedded, { width: placement.width, height: placement.height });
}

/** Whether the page is shown turned (its /Rotate), which an embedded page loses. */
function isTurned(page: PDFPage): boolean {
  return page.getRotation().angle % 360 !== 0;
}

/**
 * One label page on a sheet of its own. A page that already is A4 goes as it came, and so does a
 * blank one (it has nothing to grow, and the library cannot embed it) or a turned one (embedding
 * would print it sideways).
 */
async function addLabelSheet(
  merged: PDFDocument,
  source: PDFDocument,
  index: number,
  sourcePage: PDFPage,
): Promise<void> {
  if (
    isA4Sheet(sourcePage.getSize()) ||
    sourcePage.node.Contents() === undefined ||
    isTurned(sourcePage)
  ) {
    const [copied] = await merged.copyPages(source, [index]);
    if (copied === undefined) {
      throw new Error(`Label page ${index} could not be copied`);
    }
    merged.addPage(copied);
    return;
  }
  placeOnSheet(merged, await merged.embedPage(sourcePage));
}
