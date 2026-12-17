import type { PDFDocument, PDFPage } from "@cantoo/pdf-lib";
import type { LabelFile } from "./batch-labels";
import { A4_SHEET, fitOnSheet, isA4Sheet } from "./label-sheet";
import type { PickingList } from "./picking-list";
import { addPickingListSheets } from "./picking-list-pdf";

function bytesOf(file: LabelFile): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(file.contentBase64), (character) => character.charCodeAt(0));
}

export interface LabelPdfInput {
  files: readonly LabelFile[];
  /** The products to separate, printed first; null leaves the list out. */
  picking: PickingList | null;
  /** Product photos as JPEG, by image link; a product without one gets an empty frame. */
  photos: ReadonlyMap<string, Uint8Array>;
}

/**
 * The batch as one A4 file: the picking list, then every label page in the order of `files`,
 * each on a sheet of its own. A page that already is A4 (Shopee's) is kept as it came; a smaller
 * one (Mercado Livre's 10 × 15 cm) grows to fill the sheet, its shape kept. The PDF library loads
 * only here, when labels print, so the order list never carries it.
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
    const source = await lib.PDFDocument.load(bytesOf(file));
    for (const [index, sourcePage] of source.getPages().entries()) {
      await addLabelSheet(merged, source, index, sourcePage);
    }
  }
  return await merged.save();
}

/**
 * One label page on a sheet of its own. A page that already is A4 goes as it came, and so does a
 * blank one: it has nothing to grow, and the library cannot embed it.
 */
async function addLabelSheet(
  merged: PDFDocument,
  source: PDFDocument,
  index: number,
  sourcePage: PDFPage,
): Promise<void> {
  if (isA4Sheet(sourcePage.getSize()) || sourcePage.node.Contents() === undefined) {
    const [copied] = await merged.copyPages(source, [index]);
    if (copied === undefined) {
      throw new Error(`Label page ${index} could not be copied`);
    }
    merged.addPage(copied);
    return;
  }
  const embedded = await merged.embedPage(sourcePage);
  const placement = fitOnSheet(embedded);
  const sheet = merged.addPage([A4_SHEET.width, A4_SHEET.height]);
  sheet.moveTo(placement.left, placement.bottom);
  sheet.drawPage(embedded, { width: placement.width, height: placement.height });
}
