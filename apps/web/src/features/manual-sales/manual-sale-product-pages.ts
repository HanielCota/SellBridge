// The server takes at most this many pages; past it, typing narrows the search instead.
const MAX_RESULT_PAGES = 50;

/** The next page of product results to ask for, or undefined when every reachable one is shown. */
export function nextProductPage(last: { page: number; totalPages: number }): number | undefined {
  if (last.page < Math.min(last.totalPages, MAX_RESULT_PAGES)) {
    return last.page + 1;
  }
  return undefined;
}
