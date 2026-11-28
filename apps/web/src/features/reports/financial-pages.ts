import type { FinancialSearch } from "@sellbridge/shared/schemas";

type StatementParameters = Pick<
  FinancialSearch,
  "query" | "stage" | "page" | "pageSize" | "sort" | "direction"
>;

/**
 * Whether an address of the summary (/financeiro) is really about the order list: a search, a
 * stage, a page, a page size or an order other than the default only mean something on the
 * statement, so such links (notifications, old bookmarks) open /financeiro/extrato. A picked day
 * stays on the summary, which shows that day's totals.
 */
export function opensStatement(search: StatementParameters): boolean {
  return (
    search.query !== undefined ||
    search.stage !== undefined ||
    search.page > 1 ||
    search.pageSize !== 20 ||
    search.sort !== "orderedAt" ||
    search.direction !== "desc"
  );
}
