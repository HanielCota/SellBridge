import type { SupplierConversationsSearch } from "@sellbridge/shared/schemas";
import type { SupplierReportDays } from "@sellbridge/shared/supplier-support-report";
import { infiniteQueryOptions, keepPreviousData, queryOptions } from "@tanstack/react-query";
import { nextPage } from "@/lib/next-page";
import {
  countMyUnreadConversations,
  getMyConversation,
  getMyConversationOrder,
  getMySupportReport,
  listMyConversationOrders,
  listMyConversations,
  listMyConversationStores,
  listMyResellerStores,
  staffGetConversation,
} from "./supplier-support.functions";

/** Same pace as the website tickets: an open thread picks up the other side's replies. */
const THREAD_REFRESH_MILLISECONDS = 15_000;
const LIST_REFRESH_MILLISECONDS = 30_000;
const COUNT_REFRESH_MILLISECONDS = 60_000;

// Under "tickets", so the same invalidations as the website support refresh these too.
export const myConversationsQueryOptions = (search: SupplierConversationsSearch) =>
  queryOptions({
    queryKey: ["tickets", "conversations", search],
    queryFn: () => listMyConversations({ data: search }),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MILLISECONDS,
  });

export const myUnreadConversationsQueryOptions = () =>
  queryOptions({
    queryKey: ["tickets", "conversations", "unread"],
    queryFn: () => countMyUnreadConversations(),
    refetchInterval: COUNT_REFRESH_MILLISECONDS,
  });

export const myConversationQueryOptions = (ticketId: string) =>
  queryOptions({
    queryKey: ["tickets", "conversations", "detail", ticketId],
    queryFn: () => getMyConversation({ data: { ticketId } }),
    refetchInterval: THREAD_REFRESH_MILLISECONDS,
  });

export const staffConversationQueryOptions = (ticketId: string) =>
  queryOptions({
    queryKey: ["tickets", "admin", "detail", "conversation", ticketId],
    queryFn: () => staffGetConversation({ data: { ticketId } }),
    refetchInterval: THREAD_REFRESH_MILLISECONDS,
  });

export const myConversationStoresQueryOptions = () =>
  queryOptions({
    queryKey: ["conversation-stores"],
    queryFn: () => listMyConversationStores(),
  });

export const myResellerStoresQueryOptions = () =>
  queryOptions({
    queryKey: ["conversation-reseller-stores"],
    queryFn: () => listMyResellerStores(),
  });

export const myConversationOrderQueryOptions = (orderId: string | undefined) =>
  queryOptions({
    queryKey: ["conversation-order", orderId],
    queryFn: () => (orderId === undefined ? null : getMyConversationOrder({ data: { orderId } })),
    enabled: orderId !== undefined,
  });

export const myConversationOrdersQueryOptions = (storeConnectionId: string, query: string) =>
  infiniteQueryOptions({
    queryKey: ["conversation-orders", storeConnectionId, query],
    queryFn: ({ pageParam }) =>
      listMyConversationOrders({
        data: { storeConnectionId, query: query === "" ? undefined : query, page: pageParam },
      }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
  });

export const mySupportReportQueryOptions = (days: SupplierReportDays) =>
  queryOptions({
    queryKey: ["tickets", "conversations", "report", days],
    queryFn: () => getMySupportReport({ data: { dias: days } }),
    placeholderData: keepPreviousData,
  });
