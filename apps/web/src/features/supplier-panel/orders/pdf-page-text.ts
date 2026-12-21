import type { PDFPageProxy } from "pdfjs-dist";
import type { TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api";
import {
  type InkSpan,
  type PageInk,
  type PageText,
  type PageTextItem,
  needsPageInk,
} from "./shopee-label-layout";

/** Pixels per PDF point when a page is drawn to find its ink: half a point is fine enough. */
const INK_SCALE = 2;
/** A pixel darker than this on any channel is ink; lighter is paper (anti-aliasing included). */
const PAPER_LEVEL = 230;
const CHANNELS = 4;
const WHITE = 255;

function isTextItem(item: TextItem | TextMarkedContent): item is TextItem {
  return "str" in item;
}

function isInk(pixels: Uint8ClampedArray, offset: number): boolean {
  const alpha = pixels[offset + 3] ?? 0;
  if (alpha === 0) {
    return false;
  }
  const darkest = Math.min(
    pixels[offset] ?? WHITE,
    pixels[offset + 1] ?? WHITE,
    pixels[offset + 2] ?? WHITE,
  );
  return darkest < PAPER_LEVEL;
}

/** The leftmost and rightmost ink of one pixel row, in points; null for a blank row. */
function rowSpan(pixels: Uint8ClampedArray, width: number, row: number): InkSpan | null {
  let left: number | null = null;
  let right: number | null = null;
  for (let column = 0; column < width; column += 1) {
    if (isInk(pixels, (row * width + column) * CHANNELS)) {
      left ??= column;
      right = column + 1;
    }
  }
  if (left === null || right === null) {
    return null;
  }
  return { left: left / INK_SCALE, right: right / INK_SCALE };
}

/** Draws the page and reads, row by row from its bottom, where something was drawn. */
async function pageInk(page: PDFPageProxy): Promise<PageInk> {
  const viewport = page.getViewport({ scale: INK_SCALE });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    throw new Error("Canvas has no 2D context");
  }
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  const rows = Array.from({ length: height }, (_, fromBottom) =>
    rowSpan(data, width, height - 1 - fromBottom),
  );
  return { rowHeight: 1 / INK_SCALE, rows };
}

/**
 * Every page's text with where it sits, read in the browser, to find the labels on a sheet. A
 * sheet a label may be cut out of is also drawn, to keep whole what it draws past its text.
 */
export async function readPdfPageText(bytes: Uint8Array): Promise<PageText[]> {
  // Loaded on demand: the PDF reader is large and only printing needs it.
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: bytes });
  try {
    const document = await task.promise;
    const pages: PageText[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const [viewLeft, viewBottom, viewRight, viewTop] = page.view;
      const content = await page.getTextContent();
      const items: PageTextItem[] = content.items.filter(isTextItem).map((item) => ({
        text: item.str,
        left: (item.transform[4] ?? 0) - (viewLeft ?? 0),
        bottom: (item.transform[5] ?? 0) - (viewBottom ?? 0),
        width: item.width,
        height: item.height,
      }));
      const text: PageText = {
        width: (viewRight ?? 0) - (viewLeft ?? 0),
        height: (viewTop ?? 0) - (viewBottom ?? 0),
        items: items.filter((item) => item.text.trim() !== ""),
      };
      pages.push(needsPageInk(text) ? { ...text, ink: await pageInk(page) } : text);
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
