import { AI_COVER_WAITING_REASON } from "@sellbridge/shared/listing-ai";
import { and, eq, gte, inArray, min, or, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { listingTargets } from "../schema/index.ts";

/**
 * Every publication of a reseller that is still going out, plus the ones of the same round that
 * already finished: what the floating progress button shows on every page.
 */
export interface PublishActivity {
  /** Queued, running or waiting for an automatic retry. */
  going: number;
  /** Held until its AI cover exists; it goes out by itself afterwards. */
  waitingForCover: number;
  published: number;
  failed: number;
  /** When the round began: its oldest publication, or the start the caller already knew. */
  roundStartedAt: Date | null;
}

/** Finished publications older than this never count in a round, even if one stays stuck. */
const ROUND_LOOKBACK_IN_MS = 24 * 60 * 60 * 1000;
/**
 * A batch is created in one go, but its first listings may finish before the page asks: those
 * created this long before the oldest one still going out belong to the same round.
 */
const SAME_BATCH_WINDOW_IN_MS = 10 * 60 * 1000;
const IN_PROGRESS_STATUSES = ["pending", "publishing"] as const;

const NO_ACTIVITY: PublishActivity = {
  going: 0,
  waitingForCover: 0,
  published: 0,
  failed: 0,
  roundStartedAt: null,
};

function earliestDate(first: Date | null, second: Date | null): Date | null {
  if (first === null) {
    return second;
  }
  if (second === null) {
    return first;
  }
  return first < second ? first : second;
}

async function roundStartFromInProgress(
  database: Database,
  tenantId: string,
): Promise<Date | null> {
  const [row] = await database
    .select({ oldest: min(listingTargets.createdAt) })
    .from(listingTargets)
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        inArray(listingTargets.status, [...IN_PROGRESS_STATUSES]),
      ),
    );
  const oldest = row?.oldest ?? null;
  return oldest === null ? null : new Date(oldest.getTime() - SAME_BATCH_WINDOW_IN_MS);
}

/**
 * Counts the reseller's publications of the current round. A round starts shortly before its
 * oldest publication still going out (or at `knownStart`, the start the screen already showed) and
 * holds every publication created since, finished or not.
 *
 * @param knownStart - The round start the caller kept; null when it knows of none.
 * @param now - Injected clock for the lookback limit.
 */
export async function getPublishActivity(
  database: Database,
  tenantId: string,
  knownStart: Date | null,
  now: Date,
): Promise<PublishActivity> {
  const roundStartedAt = earliestDate(
    knownStart,
    await roundStartFromInProgress(database, tenantId),
  );
  if (roundStartedAt === null) {
    return NO_ACTIVITY;
  }
  const lookback = new Date(now.getTime() - ROUND_LOOKBACK_IN_MS);
  const countFrom = roundStartedAt > lookback ? roundStartedAt : lookback;
  const inProgress = inArray(listingTargets.status, [...IN_PROGRESS_STATUSES]);
  const waiting = sql`${listingTargets.status} = 'pending' and ${listingTargets.errorReason} is not distinct from ${AI_COVER_WAITING_REASON}`;
  const [row] = await database
    .select({
      going: sql<number>`count(*) filter (where ${inProgress} and not (${waiting}))`.mapWith(
        Number,
      ),
      waitingForCover: sql<number>`count(*) filter (where ${waiting})`.mapWith(Number),
      published:
        sql<number>`count(*) filter (where ${inArray(listingTargets.status, ["published", "paused"])})`.mapWith(
          Number,
        ),
      failed: sql<number>`count(*) filter (where ${eq(listingTargets.status, "error")})`.mapWith(
        Number,
      ),
    })
    .from(listingTargets)
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        or(inProgress, gte(listingTargets.createdAt, countFrom)),
      ),
    );
  if (row === undefined) {
    return NO_ACTIVITY;
  }
  return { ...row, roundStartedAt };
}
