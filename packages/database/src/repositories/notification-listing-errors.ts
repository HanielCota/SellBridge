import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { listings, listingTargets, storeConnections } from "../schema/index.ts";

/** A refused publication, or every refused publication of one store when there are several. */
export interface ListingErrorEvent {
  kind: "listing_error";
  /** The target when it stands alone; the store when it sums up several. */
  entityId: string;
  at: Date;
  listingTitle: string;
  errorReason: string | null;
}

export interface ListingErrorRow {
  targetId: string;
  storeConnectionId: string;
  shopName: string;
  at: Date;
  title: string;
  errorReason: string | null;
  /** Every refused publication of the store, including the ones not read. */
  storeErrorCount: number;
}

/** Enough to name the usual reasons; the count comes from the database, not from these rows. */
const ROWS_READ = 500;
const REASON_LENGTH = 120;

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function mostCommonReason(
  rows: readonly ListingErrorRow[],
): { reason: string; count: number } | null {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const reason = row.errorReason?.trim() ?? "";
    if (reason === "") {
      continue;
    }
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  const [top] = [...counts.entries()].toSorted((first, second) => second[1] - first[1]);
  return top === undefined ? null : { reason: top[0], count: top[1] };
}

function storeSummary(
  rows: readonly ListingErrorRow[],
  newest: ListingErrorRow,
): ListingErrorEvent {
  const top = mostCommonReason(rows);
  const reasonLine =
    top === null
      ? "O marketplace não disse o motivo. Abra as publicações com erro para ver cada uma."
      : `${top.count} de ${newest.storeErrorCount}: ${clip(top.reason, REASON_LENGTH)}`;
  return {
    kind: "listing_error",
    entityId: newest.storeConnectionId,
    at: newest.at,
    listingTitle: `${newest.storeErrorCount} produtos em ${newest.shopName}`,
    errorReason: reasonLine,
  };
}

/**
 * One bell entry per store: the refusal itself when the store has one, a count with the usual
 * reason when a batch was refused, so no refusal is left out of the bell. Newest store first.
 */
export function groupListingErrors(
  rows: readonly ListingErrorRow[],
  limit: number,
): ListingErrorEvent[] {
  const byStore = new Map<string, ListingErrorRow[]>();
  for (const row of rows) {
    byStore.set(row.storeConnectionId, [...(byStore.get(row.storeConnectionId) ?? []), row]);
  }
  const events = [...byStore.values()].flatMap((storeRows) => {
    const [newest] = storeRows;
    if (newest === undefined) {
      return [];
    }
    if (newest.storeErrorCount === 1) {
      return [
        {
          kind: "listing_error" as const,
          entityId: newest.targetId,
          at: newest.at,
          listingTitle: newest.title,
          errorReason: newest.errorReason,
        },
      ];
    }
    return [storeSummary(storeRows, newest)];
  });
  return events
    .toSorted((first, second) => second.at.getTime() - first.at.getTime())
    .slice(0, limit);
}

/** Publications the marketplace refused for good and nobody retried yet. */
export async function listingErrorEvents(
  database: Database,
  tenantId: string,
  limit: number,
): Promise<ListingErrorEvent[]> {
  const rows = await database
    .select({
      targetId: listingTargets.id,
      storeConnectionId: listingTargets.storeConnectionId,
      shopName: storeConnections.shopName,
      at: listingTargets.updatedAt,
      title: listings.title,
      errorReason: listingTargets.errorReason,
      storeErrorCount: sql<number>`(count(*) over (partition by ${listingTargets.storeConnectionId}))::int`,
    })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(and(eq(listingTargets.tenantId, tenantId), eq(listingTargets.status, "error")))
    .orderBy(desc(listingTargets.updatedAt))
    .limit(ROWS_READ);
  return groupListingErrors(rows, limit);
}
