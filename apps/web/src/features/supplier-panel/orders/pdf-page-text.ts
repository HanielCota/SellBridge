import type { TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api";
import type { PageText, PageTextItem } from "./shopee-label-layout";

function isTextItem(item: TextItem | TextMarkedContent): item is TextItem {
  return "str" in item;
}

/** Every page's text with where it sits, read in the browser, to find the labels on a sheet. */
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
      pages.push({
        width: (viewRight ?? 0) - (viewLeft ?? 0),
        height: (viewTop ?? 0) - (viewBottom ?? 0),
        items: items.filter((item) => item.text.trim() !== ""),
      });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
