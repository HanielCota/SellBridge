import {
  type ListingPauseReason,
  readListingPauseReason,
} from "@sellbridge/shared/listing-pause-reasons";
import { unavailableReason, type UnavailableReason } from "@sellbridge/shared/catalog-availability";
import { notFoundError } from "@sellbridge/shared/errors";
import { readRefusalFixer, type RefusalFixer } from "@sellbridge/shared/refusal-fixers";
import { daysBefore } from "@sellbridge/shared/time";
import {
  toPaginated,
  type ListingSort,
  type Paginated,
  type Pagination,
} from "@sellbridge/shared/schemas";
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  ilike,
  inArray,
  max,
  sql,
  sum,
  type SQL,
} from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  categories,
  listingFamilies,
  listings,
  listingTargets,
  orderItems,
  orders,
  storeConnections,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import { hasActiveTargets } from "./active-targets.ts";
import { availableStock } from "./sql/available-stock.ts";
import { isCountedOrder } from "./sql/counted-orders.ts";
import { productWeightGrams } from "./sql/product-weight.ts";
import { timestampOf } from "./sql/raw-values.ts";
import { containsPattern } from "./sql/search-pattern.ts";
import {
  listingCoversCostColumn,
  listingSellableByProduct,
  productListableColumn,
  supplierOpenColumn,
} from "./sql/sellable.ts";

type ListingTargetStatus = (typeof listingTargets.$inferSelect)["status"];

const SALES_WINDOW_DAYS = 30;

export interface ListingStoreStatus {
  id: string;
  storeConnectionId: string;
  status: ListingTargetStatus;
  errorReason: string | null;
  /** Who has to act on `errorReason`: the supplier's data or the title; null for anything else. */
  errorFixedBy: RefusalFixer | null;
  /** When the reseller told the supplier about this refusal; null while not told. */
  supplierNotifiedAt: Date | null;
  /** Why this store is paused; null while it sells or for a reason this version does not know. */
  pauseReason: ListingPauseReason | null;
  /** Why the marketplace did not take the description of this live listing; null when it did. */
  descriptionError: string | null;
  /** Why the marketplace refused the last stock or price update of this store; null when it took it. */
  syncError: string | null;
  attempts: number;
  /** Whether the marketplace already holds an ad for this store: it returned an id, link or not. */
  onMarketplace: boolean;
  /** An item creation started and was never confirmed or refused: the item may be live there. */
  creationInDoubt: boolean;
  /** The reseller deleted this publication; the worker is ending it on the marketplace. */
  removing: boolean;
  /** Why the marketplace refused the last deletion, in the reseller's words; null otherwise. */
  removalError: string | null;
  externalUrl: string | null;
  publishedAt: Date | null;
  storeName: string;
  marketplace: (typeof storeConnections.$inferSelect)["marketplace"];
  /** The reseller disconnected this store: nothing on it can be paused, resumed or synced. */
  storeDisconnected: boolean;
  /** SellBridge ended it before it went out: nothing publishes it again. */
  closed: boolean;
}

/** The grouped publication a listing belongs to: one marketplace ad with its variations. */
export interface ListingFamilyRef {
  id: string;
  name: string;
}

/** One product listing with its status in every store it was sent to. */
export interface ListingOverviewRow {
  catalogKind?: "supplier" | "seller";
  listingId: string;
  /** The supplier product the listing sells. */
  productId: string;
  title: string;
  priceCents: number;
  costCents: number;
  /** Net weight from the NF-e data, in grams; null when the supplier gave none. */
  weightGrams: number | null;
  sku: string;
  stock: number;
  imageUrl: string | null;
  categorySlug: string | null;
  categoryName: string | null;
  supplierId: string;
  supplierName: string;
  createdAt: Date;
  updatedAt: Date;
  unitsSold: number;
  /** Units sold per day over the sales window, oldest first. */
  dailySales: number[];
  stores: ListingStoreStatus[];
  /** Why the supplier keeps the product off the marketplaces; null while it can be sold. */
  unavailable: UnavailableReason | null;
  /** The grouped publication this listing is a variation of; null for a plain product. */
  family: ListingFamilyRef | null;
  /** The variation's colour and size: the reseller's choice, else the supplier grid's. */
  variantColor: string | null;
  variantSize: string | null;
}

/** How many listings have at least one store in each status (one listing can count twice). */
export interface ListingStatusCounts {
  all: number;
  published: number;
  error: number;
  paused: number;
}

export interface ListingOverviewFilters {
  status?: ListingTargetStatus | undefined;
  search?: string | undefined;
  sort?: ListingSort | undefined;
}

function hasTargetWith(status: ListingTargetStatus | undefined): SQL {
  const targetFilter = status ? sql` and ${listingTargets.status} = ${status}` : sql``;
  return sql`exists (select 1 from ${listingTargets} where ${listingTargets.listingId} = ${listings.id}${targetFilter})`;
}

/** Whether the listing is live on a store the reseller has not disconnected. */
function hasLiveTargetOnLinkedStore(): SQL {
  return sql`exists (select 1 from ${listingTargets} inner join ${storeConnections} on ${storeConnections.id} = ${listingTargets.storeConnectionId} where ${listingTargets.listingId} = ${listings.id} and ${listingTargets.status} = 'published' and ${storeConnections.status} <> 'disconnected')`;
}

/**
 * The status tab a listing belongs to. A live listing the supplier's catalog stops (inactive
 * product or supplier, cost above the price) or whose store was disconnected sells nothing
 * through SellBridge: it counts as paused and leaves the live tab.
 */
function inStatusTab(status: ListingTargetStatus | undefined): SQL {
  if (status === "published") {
    return sql`(${hasLiveTargetOnLinkedStore()} and ${listingSellableByProduct()})`;
  }
  if (status === "paused") {
    return sql`(${hasTargetWith("paused")} or (${hasTargetWith("published")} and not (${hasLiveTargetOnLinkedStore()} and ${listingSellableByProduct()})))`;
  }
  return hasTargetWith(status);
}

function listingConditions(tenantId: string, filters: ListingOverviewFilters): SQL | undefined {
  const conditions: SQL[] = [eq(listings.tenantId, tenantId)];
  if (filters.search) {
    conditions.push(ilike(listings.title, containsPattern(filters.search)));
  }
  conditions.push(inStatusTab(filters.status));
  return and(...conditions);
}

/**
 * The sales window the page sorts by and the cards count over. Both ends come from one
 * clock reading, so the sort, the units on each card and the daily series always agree:
 * orders after `until` (dated in the future) or at/before `since` count nowhere.
 */
interface SalesWindow {
  since: Date;
  until: Date;
}

function salesWindowEndingAt(until: Date): SalesWindow {
  return { since: daysBefore(SALES_WINDOW_DAYS, until), until };
}

function orderedWithin(salesWindow: SalesWindow): SQL {
  return sql`${orders.orderedAt} > ${timestampOf(salesWindow.since)}
    and ${orders.orderedAt} <= ${timestampOf(salesWindow.until)}`;
}

/** Units sold in the sales window, as a correlated subquery so the page can sort by it. */
function unitsSoldInWindow(salesWindow: SalesWindow): SQL<number> {
  return sql<number>`(
    select coalesce(sum(${orderItems.quantity}), 0)
    from ${orderItems}
    inner join ${orders} on ${orders.id} = ${orderItems.orderId}
    inner join ${listingTargets} on ${listingTargets.id} = ${orderItems.listingTargetId}
      and ${listingTargets.tenantId} = ${orderItems.tenantId}
    where ${listingTargets.listingId} = ${listings.id}
      and ${orderedWithin(salesWindow)}
      and ${isCountedOrder(orders.status)}
  )`;
}

function listingOrder(sort: ListingSort | undefined, salesWindow: SalesWindow): SQL[] {
  const newestFirst = [desc(listings.createdAt), desc(listings.id)];
  if (sort === "best_selling") {
    return [desc(unitsSoldInWindow(salesWindow)), ...newestFirst];
  }
  return newestFirst;
}

async function pageOfListingIds(
  database: Database,
  where: SQL | undefined,
  order: SQL[],
  pagination: Pagination,
): Promise<{ ids: string[]; total: number }> {
  const [rows, totals] = await Promise.all([
    database
      .select({ id: listings.id })
      .from(listings)
      .where(where)
      .orderBy(...order)
      .limit(pagination.pageSize)
      .offset((pagination.page - 1) * pagination.pageSize),
    database.select({ total: count() }).from(listings).where(where),
  ]);
  return { ids: rows.map((row) => row.id), total: totals.at(0)?.total ?? 0 };
}

/** What `unavailableReason` needs; the query joins supplier_products and suppliers. */
/** Shared with listing-actions.ts, which checks availability before a resume. */
export const availabilityColumns = {
  productActive: productListableColumn(),
  supplierActive: suppliers.active,
  supplierOpen: supplierOpenColumn(),
  priceCoversCost: listingCoversCostColumn(),
};

async function selectListingDetails(database: Database, ids: string[]) {
  return database
    .select({
      listingId: listings.id,
      productId: listings.supplierProductId,
      title: listings.title,
      priceCents: listings.priceCents,
      costCents: supplierProducts.costCents,
      weightGrams: productWeightGrams,
      sku: supplierProducts.sku,
      stock: availableStock,
      imageUrl: sql<string | null>`${supplierProducts.imageUrls}[1]`,
      categorySlug: categories.slug,
      categoryName: categories.name,
      supplierId: suppliers.id,
      supplierName: suppliers.name,
      catalogKind: suppliers.catalogKind,
      createdAt: listings.createdAt,
      familyId: listingFamilies.id,
      familyName: listingFamilies.name,
      variantColor: sql<
        string | null
      >`coalesce(${listings.variantColor}, ${supplierProducts.color})`,
      variantSize: sql<string | null>`coalesce(${listings.variantSize}, ${supplierProducts.size})`,
      ...availabilityColumns,
    })
    .from(listings)
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .leftJoin(categories, eq(categories.id, supplierProducts.categoryId))
    .leftJoin(listingFamilies, eq(listingFamilies.id, listings.familyId))
    .where(inArray(listings.id, ids));
}

async function selectStoreStatuses(database: Database, ids: string[]) {
  return database
    .select({
      listingId: listingTargets.listingId,
      id: listingTargets.id,
      storeConnectionId: listingTargets.storeConnectionId,
      status: listingTargets.status,
      errorReason: listingTargets.errorReason,
      errorFixedBy: listingTargets.errorFixedBy,
      supplierNotifiedAt: listingTargets.supplierNotifiedAt,
      pauseReason: listingTargets.pauseReason,
      descriptionError: listingTargets.descriptionError,
      syncError: listingTargets.syncError,
      attempts: listingTargets.attempts,
      onMarketplace: sql<boolean>`${listingTargets.externalId} is not null`,
      creationInDoubt: sql<boolean>`${listingTargets.creationStartedAt} is not null`,
      removing: sql<boolean>`${listingTargets.removalRequestedAt} is not null`,
      removalError: listingTargets.removalError,
      externalUrl: listingTargets.externalUrl,
      publishedAt: listingTargets.publishedAt,
      updatedAt: listingTargets.updatedAt,
      storeName: storeConnections.shopName,
      marketplace: storeConnections.marketplace,
      storeDisconnected: sql<boolean>`${storeConnections.status} = 'disconnected'`,
      closed: sql<boolean>`${listingTargets.closedAt} is not null`,
    })
    .from(listingTargets)
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(inArray(listingTargets.listingId, ids))
    .orderBy(storeConnections.shopName);
}

/**
 * Units sold per listing and day over the sales window, ignoring cancelled and returned
 * orders. Days count back from the window end (0 = its last 24 hours), so no time zone is
 * involved and every order inside the window lands on one of its days.
 */
async function selectDailySales(database: Database, ids: string[], salesWindow: SalesWindow) {
  // Inlined rather than bound: a bound parameter would make the select and the group by
  // two different expressions to Postgres. An ISO date string holds no quotes.
  const windowEnd = sql.raw(`'${salesWindow.until.toISOString()}'::timestamptz`);
  const daysAgo = sql<number>`floor(extract(epoch from (${windowEnd} - ${orders.orderedAt})) / 86400)::int`;
  return database
    .select({
      listingId: listingTargets.listingId,
      daysAgo,
      units: sum(orderItems.quantity).mapWith(Number),
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(
      listingTargets,
      and(
        eq(listingTargets.id, orderItems.listingTargetId),
        eq(listingTargets.tenantId, orderItems.tenantId),
      ),
    )
    .where(
      and(
        inArray(listingTargets.listingId, ids),
        orderedWithin(salesWindow),
        isCountedOrder(orders.status),
      ),
    )
    .groupBy(listingTargets.listingId, daysAgo);
}

type DailySalesRow = Awaited<ReturnType<typeof selectDailySales>>[number];

/** Spreads one listing's rows over the window, oldest day first, zero where nothing sold. */
function dailySeries(rows: readonly DailySalesRow[]): number[] {
  const series = Array.from({ length: SALES_WINDOW_DAYS }, () => 0);
  for (const row of rows) {
    const index = SALES_WINDOW_DAYS - 1 - row.daysAgo;
    if (index < 0 || index >= SALES_WINDOW_DAYS) {
      continue;
    }
    series[index] = (series[index] ?? 0) + row.units;
  }
  return series;
}

function sumOf(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

async function loadOverviewRows(
  database: Database,
  ids: string[],
  salesWindow: SalesWindow,
): Promise<ListingOverviewRow[]> {
  if (ids.length === 0) {
    return [];
  }
  const [details, statuses, sales] = await Promise.all([
    selectListingDetails(database, ids),
    selectStoreStatuses(database, ids),
    selectDailySales(database, ids, salesWindow),
  ]);
  const detailsById = new Map(details.map((row) => [row.listingId, row]));
  return ids.flatMap((id) => {
    const found = detailsById.get(id);
    if (!found) {
      return [];
    }
    const {
      productActive,
      supplierActive,
      supplierOpen,
      priceCoversCost,
      familyId,
      familyName,
      ...detail
    } = found;
    const family =
      familyId === null || familyName === null ? null : { id: familyId, name: familyName };
    const unavailable = unavailableReason({
      productActive,
      supplierActive,
      supplierOpen,
      priceCoversCost,
    });
    const stores = statuses
      .filter((row) => row.listingId === id)
      .map((row) => ({
        ...row,
        errorFixedBy: readRefusalFixer(row.errorFixedBy),
        pauseReason: readListingPauseReason(row.pauseReason),
      }));
    const updatedAt = new Date(Math.max(...stores.map((row) => row.updatedAt.getTime())));
    const dailySales = dailySeries(sales.filter((row) => row.listingId === id));
    return [
      {
        ...detail,
        updatedAt,
        unitsSold: sumOf(dailySales),
        dailySales,
        stores,
        unavailable,
        family,
      },
    ];
  });
}

/**
 * What one entry of the page is: a listing, or (for the reseller's cards) a grouped publication,
 * whose variations share one card. A plain product is its own group.
 */
type Counted = "listing" | "group";

// Qualified by hand: inside a select list Drizzle prints bare column names, which the sales
// subquery joined in the same select would make ambiguous.
const groupKey = sql<string>`coalesce(${sql.raw('"listings"."family_id"')}, ${sql.raw('"listings"."id"')})`;

function countedExpression(counted: Counted): SQL {
  return counted === "group" ? sql`distinct ${groupKey}` : sql`*`;
}

function countWith(status: ListingTargetStatus, counted: Counted): SQL<number> {
  return sql<number>`count(${countedExpression(counted)}) filter (where ${inStatusTab(status)})`.mapWith(
    Number,
  );
}

/** Counts for the status tabs: the search applies, the status filter itself does not. */
async function countByStatus(
  database: Database,
  tenantId: string,
  search: string | undefined,
  counted: Counted,
): Promise<ListingStatusCounts> {
  const where = listingConditions(tenantId, { search });
  const [row] = await database
    .select({
      all: counted === "group" ? countDistinct(groupKey) : count(),
      published: countWith("published", counted),
      error: countWith("error", counted),
      paused: countWith("paused", counted),
    })
    .from(listings)
    .where(where);
  return row ?? { all: 0, published: 0, error: 0, paused: 0 };
}

export type ListingOverviewPage = Paginated<ListingOverviewRow> & {
  hasActive: boolean;
  statusCounts: ListingStatusCounts;
};

/** Paginates listings (one row per product), each with its status in every store. */
export async function listListingOverview(
  database: Database,
  tenantId: string,
  filters: ListingOverviewFilters,
  pagination: Pagination,
): Promise<ListingOverviewPage> {
  const where = listingConditions(tenantId, filters);
  const salesWindow = salesWindowEndingAt(new Date());
  const [page, hasActive, statusCounts] = await Promise.all([
    pageOfListingIds(database, where, listingOrder(filters.sort, salesWindow), pagination),
    hasActiveTargets(database, tenantId),
    countByStatus(database, tenantId, filters.search, "listing"),
  ]);
  const rows = await loadOverviewRows(database, page.ids, salesWindow);
  return { ...toPaginated(rows, page.total, pagination), hasActive, statusCounts };
}

/** Units each of the tenant's listings sold in the window, for ranking groups by sales. */
function salesByListing(database: Database, tenantId: string, salesWindow: SalesWindow) {
  return database
    .select({
      listingId: listingTargets.listingId,
      units: sql<number>`sum(${orderItems.quantity})`.as("units"),
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(
      listingTargets,
      and(
        eq(listingTargets.id, orderItems.listingTargetId),
        eq(listingTargets.tenantId, orderItems.tenantId),
      ),
    )
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        orderedWithin(salesWindow),
        isCountedOrder(orders.status),
      ),
    )
    .groupBy(listingTargets.listingId)
    .as("sales");
}

/** One page of groups: a grouped publication counts once, however many variations it has. */
async function pageOfGroupKeys(
  database: Database,
  tenantId: string,
  salesWindow: SalesWindow,
  { filters, pagination }: { filters: ListingOverviewFilters; pagination: Pagination },
): Promise<{ keys: string[]; total: number }> {
  const where = listingConditions(tenantId, filters);
  const sales = salesByListing(database, tenantId, salesWindow);
  const scoped = database
    .select({
      key: sql<string>`${groupKey}`.as("group_key"),
      createdAt: sql<Date>`${listings.createdAt}`.as("listed_at"),
      units: sql<number>`coalesce(${sales.units}, 0)`.as("units_sold"),
    })
    .from(listings)
    .leftJoin(sales, eq(sales.listingId, listings.id))
    .where(where)
    .as("scoped");
  const newestFirst = [desc(max(scoped.createdAt)), desc(scoped.key)];
  const order =
    filters.sort === "best_selling"
      ? [desc(sql`sum(${scoped.units})`), ...newestFirst]
      : newestFirst;
  const [rows, totals] = await Promise.all([
    database
      .select({ key: scoped.key })
      .from(scoped)
      .groupBy(scoped.key)
      .orderBy(...order)
      .limit(pagination.pageSize)
      .offset((pagination.page - 1) * pagination.pageSize),
    database
      .select({ total: countDistinct(groupKey) })
      .from(listings)
      .where(where),
  ]);
  return { keys: rows.map((row) => row.key), total: totals.at(0)?.total ?? 0 };
}

/** Every listing of the groups, a group's variations together and in the order they were published. */
async function listingIdsOfGroups(
  database: Database,
  tenantId: string,
  keys: readonly string[],
): Promise<string[]> {
  if (keys.length === 0) {
    return [];
  }
  const members = await database
    .select({ id: listings.id, key: groupKey })
    .from(listings)
    .where(and(eq(listings.tenantId, tenantId), inArray(groupKey, [...keys])))
    .orderBy(listings.createdAt, listings.id);
  const position = new Map(keys.map((key, index) => [key, index]));
  return members
    .toSorted((left, right) => (position.get(left.key) ?? 0) - (position.get(right.key) ?? 0))
    .map((member) => member.id);
}

/**
 * The reseller's Publicações page: paginates grouped publications (one marketplace ad with its
 * colours) as one entry each and returns every variation of each group, so the page shows them on
 * one card. The filters pick the groups; a picked group comes with all its variations.
 */
export async function listListingCards(
  database: Database,
  tenantId: string,
  filters: ListingOverviewFilters,
  pagination: Pagination,
): Promise<ListingOverviewPage> {
  const salesWindow = salesWindowEndingAt(new Date());
  const [page, hasActive, statusCounts] = await Promise.all([
    pageOfGroupKeys(database, tenantId, salesWindow, { filters, pagination }),
    hasActiveTargets(database, tenantId),
    countByStatus(database, tenantId, filters.search, "group"),
  ]);
  const ids = await listingIdsOfGroups(database, tenantId, page.keys);
  const rows = await loadOverviewRows(database, ids, salesWindow);
  return { ...toPaginated(rows, page.total, pagination), hasActive, statusCounts };
}

/** One listing of the tenant, shaped like a row of the overview; not found for other tenants. */
export async function getListingOverview(
  database: Database,
  tenantId: string,
  listingId: string,
): Promise<ListingOverviewRow> {
  const [owned] = await database
    .select({ id: listings.id })
    .from(listings)
    .where(and(eq(listings.tenantId, tenantId), eq(listings.id, listingId)))
    .limit(1);
  if (!owned) {
    throw notFoundError("Publicação não encontrada");
  }
  const [row] = await loadOverviewRows(database, [owned.id], salesWindowEndingAt(new Date()));
  if (!row) {
    throw notFoundError("Publicação não encontrada");
  }
  return row;
}
