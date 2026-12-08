/** Resellers per page in the AI costs table, the biggest spenders first. */
export const AI_COSTS_PAGE_SIZE = 20;

export interface CostsPage<Row> {
  readonly items: readonly Row[];
  readonly page: number;
  readonly totalPages: number;
  readonly total: number;
}

/** One page of the already sorted rows; a page past the end shows the last one. */
export function costsPage<Row>(
  rows: readonly Row[],
  requestedPage: number,
  pageSize = AI_COSTS_PAGE_SIZE,
): CostsPage<Row> {
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const wholePage = Number.isFinite(requestedPage) ? Math.trunc(requestedPage) : 1;
  const page = Math.min(Math.max(1, wholePage), totalPages);
  const start = (page - 1) * pageSize;
  return { items: rows.slice(start, start + pageSize), page, totalPages, total: rows.length };
}
