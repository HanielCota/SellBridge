import type { ProblemService } from "@sellbridge/shared/problem-areas";
import {
  SERVER_LOG_MAXIMUM_BYTES,
  SERVER_LOG_RETENTION_DAYS,
  type StoredLogLevel,
} from "@sellbridge/shared/server-logs";
import { and, asc, desc, eq, gte, ilike, inArray, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "../client.ts";
import { serverLogs } from "../schema/index.ts";

/** One log entry to keep, as the log store buffered it. */
export interface NewServerLog {
  loggedAt: Date;
  service: ProblemService;
  level: StoredLogLevel;
  event: string;
  traceId: string | null;
  version: string;
  line: string;
}

export interface ServerLogRow extends NewServerLog {
  id: number;
}

export interface ServerLogSearch {
  since: Date;
  until?: Date;
  levels?: readonly StoredLogLevel[];
  service?: ProblemService;
  /** Part of the event name ("order." finds every order event). */
  event?: string;
  /** Part of the entry's text, anywhere in its JSON line. */
  text?: string;
  traceId?: string;
  cursor?: { loggedAt: Date; id: number };
  limit: number;
}

export interface ServerLogPage {
  items: ServerLogRow[];
  nextCursor: { loggedAt: Date; id: number } | null;
}

/** How much room the history takes: the measure the cap and the alert are checked against. */
export interface ServerLogUsage {
  rows: number;
  bytes: number;
}

/** Rows written per statement: a flush of thousands stays within Postgres' parameter limit. */
const INSERT_CHUNK_ROWS = 500;

/**
 * What a row takes besides its line: tuple header, the other columns and its three index
 * entries, rounded up. Deleted rows leave room Postgres reuses but does not give back, so the
 * cap is measured on the rows kept, never on the table's file size.
 */
const ROW_OVERHEAD_BYTES = 250;

/** Over the cap, the oldest go until the history is back under this share of it. */
const CAP_TARGET_SHARE = 0.9;

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

/** Writes the entries; an empty list writes nothing. */
export async function insertServerLogs(
  database: Database,
  entries: readonly NewServerLog[],
): Promise<void> {
  for (let start = 0; start < entries.length; start += INSERT_CHUNK_ROWS) {
    await database.insert(serverLogs).values(entries.slice(start, start + INSERT_CHUNK_ROWS));
  }
}

function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

/** Rows after the previous page's last one, in the list's order (newest first, then id). */
function afterCursor(cursor: ServerLogSearch["cursor"]): SQL | undefined {
  if (cursor === undefined) {
    return undefined;
  }
  return or(
    lt(serverLogs.loggedAt, cursor.loggedAt),
    and(eq(serverLogs.loggedAt, cursor.loggedAt), lt(serverLogs.id, cursor.id)),
  );
}

function optionalConditions(search: ServerLogSearch): (SQL | undefined)[] {
  const { levels, service, event, text, traceId } = search;
  return [
    levels === undefined || levels.length === 0 ? undefined : inArray(serverLogs.level, levels),
    service === undefined ? undefined : eq(serverLogs.service, service),
    event === undefined ? undefined : ilike(serverLogs.event, containsPattern(event)),
    text === undefined ? undefined : ilike(serverLogs.line, containsPattern(text)),
    traceId === undefined ? undefined : eq(serverLogs.traceId, traceId),
  ];
}

/** The entries that match, newest first, one page at a time. */
export async function listServerLogs(
  database: Database,
  search: ServerLogSearch,
): Promise<ServerLogPage> {
  const until = search.until === undefined ? undefined : lte(serverLogs.loggedAt, search.until);
  const rows = await database
    .select()
    .from(serverLogs)
    .where(
      and(
        gte(serverLogs.loggedAt, search.since),
        until,
        ...optionalConditions(search),
        afterCursor(search.cursor),
      ),
    )
    .orderBy(desc(serverLogs.loggedAt), desc(serverLogs.id))
    .limit(search.limit + 1);
  const items = rows.slice(0, search.limit);
  const last = items.at(-1);
  const hasMore = rows.length > search.limit;
  return {
    items,
    nextCursor: hasMore && last !== undefined ? { loggedAt: last.loggedAt, id: last.id } : null,
  };
}

/** The rows kept and the room they take; reads the whole table, so it runs hourly at most. */
export async function measureServerLogs(database: Database): Promise<ServerLogUsage> {
  const [row] = await database
    .select({
      rows: sql<number>`count(*)::bigint`.mapWith(Number),
      lineBytes: sql<number>`coalesce(sum(octet_length(${serverLogs.line})), 0)::bigint`.mapWith(
        Number,
      ),
    })
    .from(serverLogs);
  const rows = row?.rows ?? 0;
  return { rows, bytes: (row?.lineBytes ?? 0) + rows * ROW_OVERHEAD_BYTES };
}

/** How many of the oldest rows must go to bring `usage` back under the target share of the cap. */
export function rowsOverCap(usage: ServerLogUsage, maximumBytes: number): number {
  if (usage.bytes <= maximumBytes || usage.rows === 0) {
    return 0;
  }
  const bytesPerRow = usage.bytes / usage.rows;
  const excessBytes = usage.bytes - maximumBytes * CAP_TARGET_SHARE;
  return Math.min(usage.rows, Math.ceil(excessBytes / bytesPerRow));
}

async function deleteOldest(database: Database, count: number): Promise<number> {
  if (count === 0) {
    return 0;
  }
  const oldest = database
    .select({ id: serverLogs.id })
    .from(serverLogs)
    .orderBy(asc(serverLogs.loggedAt), asc(serverLogs.id))
    .limit(count);
  const deleted = await database
    .delete(serverLogs)
    .where(inArray(serverLogs.id, oldest))
    .returning({ id: serverLogs.id });
  return deleted.length;
}

export interface ServerLogPruneResult {
  expired: number;
  overCap: number;
  /** What the history takes after the pruning. */
  usage: ServerLogUsage;
}

/**
 * Deletes the entries older than the retention period, then the oldest ones while the history
 * is over its cap, bringing it back to 90% of the cap so the next hours do not prune again.
 */
export async function pruneServerLogs(
  database: Database,
  options: { now: Date; retentionDays?: number; maximumBytes?: number },
): Promise<ServerLogPruneResult> {
  const retentionDays = options.retentionDays ?? SERVER_LOG_RETENTION_DAYS;
  const maximumBytes = options.maximumBytes ?? SERVER_LOG_MAXIMUM_BYTES;
  const cutoff = new Date(options.now.getTime() - retentionDays * DAY_MILLISECONDS);
  const expired = await database
    .delete(serverLogs)
    .where(lt(serverLogs.loggedAt, cutoff))
    .returning({ id: serverLogs.id });
  const measured = await measureServerLogs(database);
  const overCap = await deleteOldest(database, rowsOverCap(measured, maximumBytes));
  const usage = overCap === 0 ? measured : await measureServerLogs(database);
  return { expired: expired.length, overCap, usage };
}

/** Whether an entry with this event was kept since `since` (the near-cap alert's daily limit). */
export async function hasServerLogSince(
  database: Database,
  event: string,
  since: Date,
): Promise<boolean> {
  const [row] = await database
    .select({ id: serverLogs.id })
    .from(serverLogs)
    .where(and(eq(serverLogs.event, event), gte(serverLogs.loggedAt, since)))
    .limit(1);
  return row !== undefined;
}

/** The history's room on disk (rows, indexes and the space Postgres keeps for reuse). */
export async function serverLogDiskBytes(database: Database): Promise<number> {
  const rows = await database.execute<{ bytes: string }>(
    sql`select pg_total_relation_size('server_logs'::regclass)::bigint::text as bytes`,
  );
  const bytes = Number(rows[0]?.bytes ?? 0);
  return Number.isFinite(bytes) ? bytes : 0;
}
