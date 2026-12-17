/** Page sizes of the stand-in labels, in PDF points, as the channels send them. */
export const STAND_IN_PAGE = {
  shopeeA4: [595, 842],
  mercadoLivre: [283, 425],
} as const;

/**
 * A small PDF a PDF library can open, one page per label, each line of `notes` kept as a comment
 * so a test can still read which labels it holds. Each page draws a line: a page without content
 * is not a label.
 */
export function standInLabelPdf(
  notes: readonly string[],
  pageCount: number,
  [width, height]: readonly [number, number],
): string {
  const stream = "0 0 m 10 10 l S";
  const pageIds = Array.from({ length: pageCount }, (_, index) => 3 + index * 2);
  const objects = [
    "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
    `2 0 obj<</Type/Pages/Kids[${pageIds.map((id) => `${id} 0 R`).join(" ")}]/Count ${pageCount}>>endobj`,
    ...pageIds.flatMap((id) => [
      `${id} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${width} ${height}]/Contents ${id + 1} 0 R>>endobj`,
      `${id + 1} 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj`,
    ]),
  ];
  const comments = notes.map((note) => `% ${note}`);
  return ["%PDF-1.4", ...comments, ...objects, "trailer<</Root 1 0 R>>", "%%EOF"].join("\n");
}
