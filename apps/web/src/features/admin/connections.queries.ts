import { infiniteQueryOptions, keepPreviousData, queryOptions } from "@tanstack/react-query";
import type { ConnectionsSearch } from "./connections";
import {
  adminCountStoreConnectionProblems,
  adminGetPlatformConnections,
  adminListStoreConnections,
} from "./connections.functions";

/** The first page has no cursor. */
const FIRST_PAGE = "";

const CONNECTIONS_QUERY_KEY = ["admin", "connections"] as const;

const PLATFORM_REFRESH_MILLISECONDS = 60_000;

export const platformConnectionsQueryOptions = () =>
  queryOptions({
    queryKey: [...CONNECTIONS_QUERY_KEY, "platforms"],
    queryFn: () => adminGetPlatformConnections(),
    refetchInterval: PLATFORM_REFRESH_MILLISECONDS,
  });

export const storeConnectionsQueryOptions = (search: ConnectionsSearch) =>
  infiniteQueryOptions({
    queryKey: [...CONNECTIONS_QUERY_KEY, "stores", search],
    queryFn: ({ pageParam }) =>
      adminListStoreConnections({
        data: { ...search, cursor: pageParam === FIRST_PAGE ? undefined : pageParam },
      }),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });

export const storeConnectionProblemCountQueryOptions = (
  marketplace: ConnectionsSearch["marketplace"],
) =>
  queryOptions({
    queryKey: [...CONNECTIONS_QUERY_KEY, "problem-count", marketplace ?? "all"],
    queryFn: () => adminCountStoreConnectionProblems({ data: { marketplace } }),
  });
