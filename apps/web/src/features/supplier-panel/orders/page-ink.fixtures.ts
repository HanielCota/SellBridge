import type { InkSpan, PageInk } from "./shopee-label-layout";

/** A rectangle drawn on a test page, in PDF points from its bottom-left corner. */
export interface DrawnBox {
  left: number;
  bottom: number;
  width: number;
  height: number;
}

const ROW_HEIGHT = 0.5;

/** The page's ink as the browser would read it, with every box in `drawn` painted. */
export function pageInkOf(pageHeight: number, drawn: readonly DrawnBox[]): PageInk {
  const rows: (InkSpan | null)[] = Array.from(
    { length: Math.ceil(pageHeight / ROW_HEIGHT) },
    () => null,
  );
  for (const box of drawn) {
    const first = Math.floor(box.bottom / ROW_HEIGHT);
    const last = Math.ceil((box.bottom + box.height) / ROW_HEIGHT);
    for (let row = first; row < last && row < rows.length; row += 1) {
      const span = rows[row];
      const right = box.left + box.width;
      rows[row] =
        span === null || span === undefined
          ? { left: box.left, right }
          : { left: Math.min(span.left, box.left), right: Math.max(span.right, right) };
    }
  }
  return { rowHeight: ROW_HEIGHT, rows };
}
