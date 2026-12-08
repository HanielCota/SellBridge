import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  like,
  max,
  notInArray,
  sql,
  type SQL,
} from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  listingTargets,
  organization,
  problemEvents,
  serverLogs,
  storeConnections,
  webhookEvents,
} from "../schema/index.ts";
import {
  countRecentOrderNotices,
  type RecentOrderNotices,
  storeOrderNoticesOf,
} from "./order-notices.ts";
import type { Marketplace, StoreStatus } from "./stores.ts";

/** A marketplace SellBridge talks to; the retired "mock" value never shows on the team page. */
export type LiveMarketplace = Exclude<Marketplace, "mock">;

/** One kind of failure seen in the window: how often and when it last happened. */
export interface MarketplaceFailureGroup {
  /** The marketplace's error name for a refusal it sent ("error_param"); null for a problem. */
  code: string | null;
  message: string;
  count: number;
  lastSeenAt: Date;
}

/** What the database already records about SellBridge's link with one marketplace. */
export interface MarketplaceHealthFacts {
  /** Latest stock, price or publication the marketplace accepted, over every store. */
  lastSuccessfulSyncAt: Date | null;
  /**
   * Latest call the marketplace read and refused for what was asked (a 4xx other than 401, 403
   * and 429, such as one seller's account or listing): proof that SellBridge's calls reach it.
   */
  lastRequestRefusedAt: Date | null;
  /** Latest notice (webhook or push) the marketplace sent with a valid signature. */
  lastNoticeAt: Date | null;
  /** Integrated (not manual) stores still connected, including the ones in trouble. */
  activeStores: number;
  /** Stores whose access expired or failed: someone has to reconnect them. */
  storesNeedingReconnect: number;
  /** New sales since the sales window start, and how many came without the marketplace notice. */
  recentOrders: RecentOrderNotices;
  failureCount: number;
  /** The most frequent failures, most frequent first. */
  topFailures: MarketplaceFailureGroup[];
}

/** Most frequent failure kinds listed on the card. */
export const MARKETPLACE_TOP_FAILURES = 5;

/**
 * Refusals the marketplace client logs as warnings and the problem recorder does not keep: the
 * marketplace's own message ("Item status error") lives only in the server log history.
 */
const REFUSAL_LOG_EVENTS: Readonly<Record<LiveMarketplace, readonly string[]>> = {
  shopee: ["shopee.refused", "shopee.unexpected_response"],
  mercado_livre: ["mercado_livre.refused"],
  tiktok_shop: [],
};

/**
 * Refusals whose status says the marketplace read the request and judged what it asked. Shopee
 * answers its refusals with 200 and an error name, so only Mercado Livre is read this way.
 */
const ANSWERED_REFUSAL_EVENTS: Readonly<Record<LiveMarketplace, readonly string[]>> = {
  shopee: [],
  mercado_livre: ["mercado_livre.refused"],
  tiktok_shop: [],
};

/** 4xx statuses about SellBridge's own access (401, 403) or pace (429), not about the request. */
const ACCESS_OR_PACE_STATUSES = ["401", "403", "429"];

/** Statuses that need someone to reconnect the store. */
const RECONNECT_STATUSES: readonly StoreStatus[] = ["expired", "error"];

function marketplaceStoreIds(marketplace: LiveMarketplace): SQL {
  return sql`(select ${storeConnections.id}::text from ${storeConnections}
    where ${storeConnections.marketplace} = ${marketplace})`;
}

async function lastSuccessfulSyncAt(
  database: Database,
  marketplace: LiveMarketplace,
): Promise<Date | null> {
  const [row] = await database
    .select({
      syncedAt: max(listingTargets.syncedAt),
      publishedAt: max(listingTargets.publishedAt),
    })
    .from(listingTargets)
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(eq(storeConnections.marketplace, marketplace));
  const dates = [row?.syncedAt ?? null, row?.publishedAt ?? null].filter(
    (date): date is Date => date !== null,
  );
  if (dates.length === 0) {
    return null;
  }
  return new Date(Math.max(...dates.map((date) => date.getTime())));
}

async function lastRequestRefusedAt(
  database: Database,
  marketplace: LiveMarketplace,
  since: Date,
): Promise<Date | null> {
  const events = ANSWERED_REFUSAL_EVENTS[marketplace];
  if (events.length === 0) {
    return null;
  }
  const status = sql<string>`substring(${serverLogs.line} from '"status":([0-9]{3})')`;
  const [row] = await database
    .select({
      loggedAt: max(serverLogs.loggedAt).mapWith((value: string | Date) => new Date(value)),
    })
    .from(serverLogs)
    .where(
      and(
        inArray(serverLogs.event, [...events]),
        gte(serverLogs.loggedAt, since),
        like(status, "4__"),
        notInArray(status, ACCESS_OR_PACE_STATUSES),
      ),
    );
  return row?.loggedAt ?? null;
}

async function lastNoticeAt(
  database: Database,
  marketplace: LiveMarketplace,
): Promise<Date | null> {
  // Newest first on the received-at index: the scan stops at the first event of the marketplace.
  const [row] = await database
    .select({ receivedAt: webhookEvents.receivedAt })
    .from(webhookEvents)
    .where(and(eq(webhookEvents.marketplace, marketplace), eq(webhookEvents.signatureValid, true)))
    .orderBy(desc(webhookEvents.receivedAt))
    .limit(1);
  return row?.receivedAt ?? null;
}

async function storeCounts(database: Database, marketplace: LiveMarketplace) {
  const [row] = await database
    .select({
      active:
        sql<number>`count(*) filter (where ${storeConnections.status} <> 'disconnected')`.mapWith(
          Number,
        ),
      needingReconnect:
        sql<number>`count(*) filter (where ${inArray(storeConnections.status, [...RECONNECT_STATUSES])})`.mapWith(
          Number,
        ),
    })
    .from(storeConnections)
    .where(and(eq(storeConnections.marketplace, marketplace), eq(storeConnections.manual, false)));
  return { active: row?.active ?? 0, needingReconnect: row?.needingReconnect ?? 0 };
}

/**
 * Problems tied to the marketplace: its own log events, or any problem about one of its stores.
 * `occurrences` counts every repeat of an open problem, so one seen again today may bring a few
 * from before the window: an upper bound, enough to tell "a few" from "many".
 */
async function problemFailures(
  database: Database,
  marketplace: LiveMarketplace,
  since: Date,
): Promise<MarketplaceFailureGroup[]> {
  return database
    .select({
      code: sql<string | null>`null`,
      message: problemEvents.message,
      count: sql<number>`sum(${problemEvents.occurrences})`.mapWith(Number),
      lastSeenAt: max(problemEvents.lastSeenAt).mapWith((value: string | Date) => new Date(value)),
    })
    .from(problemEvents)
    .where(
      and(
        gte(problemEvents.lastSeenAt, since),
        sql`(${problemEvents.event} like ${`${marketplace}.%`}
          or ${problemEvents.storeConnectionId} in ${marketplaceStoreIds(marketplace)})`,
      ),
    )
    .groupBy(problemEvents.message);
}

async function refusalFailures(
  database: Database,
  marketplace: LiveMarketplace,
  since: Date,
): Promise<MarketplaceFailureGroup[]> {
  const events = REFUSAL_LOG_EVENTS[marketplace];
  if (events.length === 0) {
    return [];
  }
  // A regular expression instead of `line::jsonb`: one unreadable line must not fail the page.
  // No error name logged: the event stands for it, so the refusal still reads as one.
  const code = sql<string>`coalesce(nullif(substring(${serverLogs.line} from '"error":"([^"]{1,120})"'), ''), ${serverLogs.event})`;
  const message = sql<string>`coalesce(substring(${serverLogs.line} from '"message":"([^"]{1,255})"'), '')`;
  return database
    .select({
      code,
      message,
      count: sql<number>`count(*)`.mapWith(Number),
      lastSeenAt: max(serverLogs.loggedAt).mapWith((value: string | Date) => new Date(value)),
    })
    .from(serverLogs)
    .where(and(inArray(serverLogs.event, [...events]), gte(serverLogs.loggedAt, since)))
    .groupBy(code, message);
}

function failureKey(group: MarketplaceFailureGroup): string {
  return `${group.code ?? ""}|${group.message}`;
}

/** Same failure from both sources counts once, with the later time. */
function mergeFailureGroups(groups: readonly MarketplaceFailureGroup[]): MarketplaceFailureGroup[] {
  const byFailure = new Map<string, MarketplaceFailureGroup>();
  for (const group of groups) {
    const key = failureKey(group);
    const previous = byFailure.get(key);
    if (previous === undefined) {
      byFailure.set(key, group);
      continue;
    }
    byFailure.set(key, {
      ...group,
      count: previous.count + group.count,
      lastSeenAt: previous.lastSeenAt > group.lastSeenAt ? previous.lastSeenAt : group.lastSeenAt,
    });
  }
  return [...byFailure.values()].toSorted(
    (left, right) =>
      right.count - left.count || right.lastSeenAt.getTime() - left.lastSeenAt.getTime(),
  );
}

/**
 * SellBridge's link with one marketplace as the database already records it: no call to the
 * marketplace is made. Failures are the ones seen since `since`, sales the ones since `ordersSince`.
 */
export async function getMarketplaceHealthFacts(
  database: Database,
  marketplace: LiveMarketplace,
  since: Date,
  ordersSince: Date,
): Promise<MarketplaceHealthFacts> {
  const [syncedAt, refusedAt, noticeAt, counts, problems, refusals, recentOrders] =
    await Promise.all([
      lastSuccessfulSyncAt(database, marketplace),
      lastRequestRefusedAt(database, marketplace, since),
      lastNoticeAt(database, marketplace),
      storeCounts(database, marketplace),
      problemFailures(database, marketplace, since),
      refusalFailures(database, marketplace, since),
      countRecentOrderNotices(database, marketplace, ordersSince),
    ]);
  const failures = mergeFailureGroups([...problems, ...refusals]);
  return {
    lastSuccessfulSyncAt: syncedAt,
    lastRequestRefusedAt: refusedAt,
    lastNoticeAt: noticeAt,
    activeStores: counts.active,
    storesNeedingReconnect: counts.needingReconnect,
    recentOrders,
    failureCount: failures.reduce((total, group) => total + group.count, 0),
    topFailures: failures.slice(0, MARKETPLACE_TOP_FAILURES),
  };
}

/** One store of any customer, for the team's connections list. */
export interface StoreConnectionOverview {
  id: string;
  marketplace: Marketplace;
  shopName: string;
  status: StoreStatus;
  lastError: string | null;
  lastWebhookAt: Date | null;
  lastSyncedAt: Date | null;
  /** Newest sale stored for the store; null when it never sold through SellBridge. */
  lastOrderAt: Date | null;
  /** Newest sale since `ordersSince` that the periodic check brought instead of a notice. */
  lastOrderWithoutNoticeAt: Date | null;
  customerName: string;
  /** The account owner, whose page the team opens; null for an account without one. */
  customerUserId: string | null;
}

export interface StoreConnectionOverviewPage {
  items: StoreConnectionOverview[];
  /** The last store of this page; null on the last page. */
  nextCursor: string | null;
}

export interface StoreConnectionOverviewQuery {
  marketplace?: LiveMarketplace | undefined;
  onlyProblems: boolean;
  /** The id of the previous page's last store. */
  cursor?: string | undefined;
  limit: number;
  /** Start of the window in which a sale without its notice is shown. */
  ordersSince: Date;
}

/** The two columns that tell a store's health, from the table or from the cursor's row. */
interface StatusColumns {
  status: SQL | typeof storeConnections.status;
  lastError: SQL | typeof storeConnections.lastError;
}

/**
 * A store needs the team when its access expired or failed, or when it is connected but its last
 * token refresh failed (`lastError`, see `storeHealth`). A disconnected store is the seller's
 * choice, not a problem.
 */
function storeProblemCondition(table: StatusColumns): SQL {
  return sql`(${table.status} in ('expired', 'error')
    or (${table.status} = 'connected' and coalesce(trim(${table.lastError}), '') <> ''))`;
}

/** Problems first, then the working stores, then the disconnected ones. */
function problemRank(table: StatusColumns): SQL<number> {
  return sql<number>`case when ${storeProblemCondition(table)} then 0
    when ${table.status} = 'disconnected' then 2 else 1 end`;
}

const ownerUserId = sql<string | null>`(select m.user_id from member m
  where m.organization_id = ${storeConnections.tenantId} and m.role = 'owner'
  order by m.created_at, m.id limit 1)`;

function listFilters(
  query: Pick<StoreConnectionOverviewQuery, "marketplace" | "onlyProblems">,
): SQL[] {
  const filters: SQL[] = [eq(storeConnections.manual, false)];
  if (query.marketplace !== undefined) {
    filters.push(eq(storeConnections.marketplace, query.marketplace));
  }
  if (query.onlyProblems) {
    filters.push(storeProblemCondition(storeConnections));
  }
  return filters;
}

/** Keyset on (rank, customer name, id), read from the cursor store as it is now. */
function afterCursor(cursor: string): SQL {
  const cursorRank = problemRank({
    status: sql`cursor_store.status`,
    lastError: sql`cursor_store.last_error`,
  });
  return sql`(${problemRank(storeConnections)}, ${organization.name}, ${storeConnections.id}) > (
    select ${cursorRank}, cursor_organization.name, cursor_store.id
    from ${storeConnections} cursor_store
    join ${organization} cursor_organization on cursor_organization.id = cursor_store.tenant_id
    where cursor_store.id = ${cursor})`;
}

async function lastSyncsOf(
  database: Database,
  storeIds: readonly string[],
): Promise<Map<string, Date | null>> {
  if (storeIds.length === 0) {
    return new Map();
  }
  const rows = await database
    .select({
      storeId: listingTargets.storeConnectionId,
      lastSyncedAt: max(listingTargets.syncedAt),
    })
    .from(listingTargets)
    .where(inArray(listingTargets.storeConnectionId, [...storeIds]))
    .groupBy(listingTargets.storeConnectionId);
  return new Map(rows.map((row) => [row.storeId, row.lastSyncedAt]));
}

/** Every customer's integrated stores, problems first, a page at a time. */
export async function listStoreConnectionsOverview(
  database: Database,
  query: StoreConnectionOverviewQuery,
): Promise<StoreConnectionOverviewPage> {
  const filters = listFilters(query);
  if (query.cursor !== undefined) {
    filters.push(afterCursor(query.cursor));
  }
  const rows = await database
    .select({
      id: storeConnections.id,
      marketplace: storeConnections.marketplace,
      shopName: storeConnections.shopName,
      status: storeConnections.status,
      lastError: storeConnections.lastError,
      lastWebhookAt: storeConnections.lastWebhookAt,
      customerName: organization.name,
      customerUserId: ownerUserId,
    })
    .from(storeConnections)
    .innerJoin(organization, eq(organization.id, storeConnections.tenantId))
    .where(and(...filters))
    .orderBy(problemRank(storeConnections), asc(organization.name), asc(storeConnections.id))
    .limit(query.limit + 1);
  const pageRows = rows.slice(0, query.limit);
  const pageIds = pageRows.map((row) => row.id);
  const [lastSyncs, orderNotices] = await Promise.all([
    lastSyncsOf(database, pageIds),
    storeOrderNoticesOf(database, pageIds, query.ordersSince),
  ]);
  const items = pageRows.map((row) => ({
    ...row,
    lastSyncedAt: lastSyncs.get(row.id) ?? null,
    lastOrderAt: orderNotices.get(row.id)?.lastOrderAt ?? null,
    lastOrderWithoutNoticeAt: orderNotices.get(row.id)?.lastOrderWithoutNoticeAt ?? null,
  }));
  const last = pageRows.at(-1);
  return {
    items,
    nextCursor: rows.length > query.limit && last !== undefined ? last.id : null,
  };
}

/** How many integrated stores need the team, optionally of one marketplace. */
export async function countStoreConnectionProblems(
  database: Database,
  marketplace: LiveMarketplace | undefined,
): Promise<number> {
  const [row] = await database
    .select({ total: sql<number>`count(*)`.mapWith(Number) })
    .from(storeConnections)
    .where(and(...listFilters({ marketplace, onlyProblems: true })));
  return row?.total ?? 0;
}
