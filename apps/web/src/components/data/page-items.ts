export type PageItem = { kind: "page"; page: number } | { kind: "gap"; key: string };

/** Up to this many pages every number shows; past it the list folds into gaps. */
const MAX_SLOTS = 7;
/** Pages shown next to the first or last one when the current page sits near that edge. */
const EDGE_RUN = 5;

function pageRange(from: number, to: number): PageItem[] {
  return Array.from({ length: to - from + 1 }, (_, index) => ({
    kind: "page" as const,
    page: from + index,
  }));
}

/**
 * The page buttons a pagination bar shows: always the first and last page, the current page with
 * its neighbours, and a gap where pages are skipped.
 */
export function pageItems(page: number, totalPages: number): PageItem[] {
  if (!Number.isFinite(totalPages) || totalPages < 1) {
    return [];
  }
  const last = Math.floor(totalPages);
  const current = Math.min(Math.max(1, Math.floor(page)), last);
  if (last <= MAX_SLOTS) {
    return pageRange(1, last);
  }
  const first: PageItem = { kind: "page", page: 1 };
  const final: PageItem = { kind: "page", page: last };
  if (current <= EDGE_RUN - 1) {
    return [...pageRange(1, EDGE_RUN), { kind: "gap", key: "end" }, final];
  }
  if (current >= last - (EDGE_RUN - 2)) {
    return [first, { kind: "gap", key: "start" }, ...pageRange(last - EDGE_RUN + 1, last)];
  }
  return [
    first,
    { kind: "gap", key: "start" },
    ...pageRange(current - 1, current + 1),
    { kind: "gap", key: "end" },
    final,
  ];
}

/** The page a typed value points to, or null when it is not a whole page inside the range. */
export function parsePageInput(text: string, totalPages: number): number | null {
  const trimmed = text.trim();
  if (trimmed === "" || !/^\d+$/.test(trimmed)) {
    return null;
  }
  const page = Number(trimmed);
  if (page < 1 || page > totalPages) {
    return null;
  }
  return page;
}
