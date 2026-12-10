import type { LabelFile } from "./batch-labels";

function bytesOf(file: LabelFile): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(file.contentBase64), (character) => character.charCodeAt(0));
}

/**
 * The PDFs of one group as a single PDF, pages in the order of `files`. The PDF library loads
 * only here, when labels print, so the order list never carries it.
 */
export async function mergeLabelPdfs(
  files: readonly LabelFile[],
): Promise<Uint8Array<ArrayBuffer>> {
  const [only] = files;
  if (only === undefined) {
    throw new Error("No label PDF to merge");
  }
  if (files.length === 1) {
    return bytesOf(only);
  }
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  const merged = await PDFDocument.create();
  for (const file of files) {
    const source = await PDFDocument.load(bytesOf(file));
    const pages = await merged.copyPages(source, source.getPageIndices());
    for (const page of pages) {
      merged.addPage(page);
    }
  }
  return await merged.save();
}
