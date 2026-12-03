import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { infiniteQueryOptions, keepPreviousData, queryOptions } from "@tanstack/react-query";
import { getFeeCheckSummaryFn, listFeeCheckParcelsFn } from "./fee-check.functions";

/** The first page has no cursor. */
const FIRST_PAGE = "";

const feeCheckKey = (search: ReportPeriodSearch) => ["admin", "fee-check", search] as const;

export const feeCheckSummaryQueryOptions = (search: ReportPeriodSearch) =>
  queryOptions({
    queryKey: [...feeCheckKey(search), "summary"],
    queryFn: () => getFeeCheckSummaryFn({ data: search }),
    placeholderData: keepPreviousData,
  });

export const feeCheckParcelsQueryOptions = (
  search: ReportPeriodSearch,
  supplierId: string,
  onlyProblems: boolean,
) =>
  infiniteQueryOptions({
    queryKey: [...feeCheckKey(search), "parcels", supplierId, onlyProblems],
    queryFn: ({ pageParam }) =>
      listFeeCheckParcelsFn({
        data: {
          ...search,
          supplierId,
          onlyProblems,
          cursor: pageParam === FIRST_PAGE ? undefined : pageParam,
        },
      }),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
