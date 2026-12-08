import { and, eq, gte, inArray, max, sql, type SQL } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orders, storeConnections } from "../schema/index.ts";
import { timestampOf } from "./sql/raw-values.ts";
import type { Marketplace } from "./stores.ts";

/**
 * A notice can carry a sale time a little after its own arrival (the clocks differ), and one that
 * lands just after the periodic check stored the sale was already on its way.
 */
const NOTICE_BEFORE_SALE = sql`interval '10 minutes'`;
const NOTICE_QUEUE_DELAY = sql`interval '1 minute'`;

/**
 * Whether a signed notice naming the order arrived before the order was stored: the sale came in
 * by the marketplace's notice, not by the periodic order check. Shopee names the order in
 * `data.ordersn`, TikTok Shop in `data.order_id`, Mercado Livre in `resource` (`/orders/{id}`).
 */
const orderCameByNotice: SQL<boolean> = sql<boolean>`exists (
  select 1 from webhook_events notice
  where notice.marketplace = ${storeConnections.marketplace}
    and notice.signature_valid
    and notice.received_at >= ${orders.orderedAt} - ${NOTICE_BEFORE_SALE}
    and notice.received_at <= ${orders.createdAt} + ${NOTICE_QUEUE_DELAY}
    and (notice.raw_payload -> 'data' ->> 'ordersn' = ${orders.externalOrderId}
      or notice.raw_payload -> 'data' ->> 'order_id' = ${orders.externalOrderId}
      or notice.raw_payload ->> 'resource' in (
        '/orders/' || ${orders.externalOrderId}, 'orders/' || ${orders.externalOrderId})))`;

/** New sales of one marketplace since a date, and how many of them came without a notice. */
export interface RecentOrderNotices {
  orders: number;
  withoutNotice: number;
}

export async function countRecentOrderNotices(
  database: Database,
  marketplace: Exclude<Marketplace, "mock">,
  since: Date,
): Promise<RecentOrderNotices> {
  const [row] = await database
    .select({
      orders: sql<number>`count(*)`.mapWith(Number),
      withoutNotice: sql<number>`count(*) filter (where not ${orderCameByNotice})`.mapWith(Number),
    })
    .from(orders)
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(and(eq(storeConnections.marketplace, marketplace), gte(orders.createdAt, since)));
  return { orders: row?.orders ?? 0, withoutNotice: row?.withoutNotice ?? 0 };
}

/** One store's sales as the team's list tells them apart from its notices. */
export interface StoreOrderNotices {
  /** Newest sale stored for the store, at any time. */
  lastOrderAt: Date | null;
  /** Newest sale since the window start that came by the periodic check, not by a notice. */
  lastOrderWithoutNoticeAt: Date | null;
}

const toDate = (value: string | Date | null): Date | null =>
  value === null ? null : new Date(value);

export async function storeOrderNoticesOf(
  database: Database,
  storeIds: readonly string[],
  since: Date,
): Promise<Map<string, StoreOrderNotices>> {
  if (storeIds.length === 0) {
    return new Map();
  }
  const rows = await database
    .select({
      storeId: orders.storeConnectionId,
      lastOrderAt: max(orders.createdAt),
      lastOrderWithoutNoticeAt: sql<string | Date | null>`max(${orders.createdAt}) filter (
        where ${orders.createdAt} >= ${timestampOf(since)} and not ${orderCameByNotice})`,
    })
    .from(orders)
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(inArray(orders.storeConnectionId, [...storeIds]))
    .groupBy(orders.storeConnectionId);
  return new Map(
    rows.map((row) => [
      row.storeId,
      {
        lastOrderAt: row.lastOrderAt,
        lastOrderWithoutNoticeAt: toDate(row.lastOrderWithoutNoticeAt),
      },
    ]),
  );
}
