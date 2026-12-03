import type { ServerLogSearchParams } from "@sellbridge/shared/schemas";
import { infiniteQueryOptions, keepPreviousData, queryOptions } from "@tanstack/react-query";
import { adminListServerLogs, adminServerLogUsage } from "./server-logs.functions";

/** The first page has no cursor. */
const FIRST_PAGE = "";

const SERVER_LOGS_QUERY_KEY = ["admin", "server-logs"] as const;

export const serverLogListQueryOptions = (search: ServerLogSearchParams) =>
  infiniteQueryOptions({
    queryKey: [...SERVER_LOGS_QUERY_KEY, "list", search],
    queryFn: ({ pageParam }) =>
      adminListServerLogs({
        data: { ...search, cursor: pageParam === FIRST_PAGE ? undefined : pageParam },
      }),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });

export const serverLogUsageQueryOptions = () =>
  queryOptions({
    queryKey: [...SERVER_LOGS_QUERY_KEY, "usage"],
    queryFn: () => adminServerLogUsage(),
  });
