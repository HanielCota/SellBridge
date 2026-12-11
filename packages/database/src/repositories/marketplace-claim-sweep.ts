import { and, asc, eq, isNull, lt, lte, or } from "drizzle-orm";
import type { Database } from "../client.ts";
import { marketplaceClaimSweepWork, storeConnections } from "../schema/index.ts";

/** Open and recently updated claims can together exceed PostgreSQL's bind parameter limit. */
const INSERT_BATCH_SIZE = 1_000;

/** Pending rows keep their place even if the marketplace discovers them again. */
export async function queueClaimSweepWork(
  database: Database,
  input: {
    storeId: string;
    claimIds: readonly string[];
    now: Date;
    recentSearchSucceeded: boolean;
  },
): Promise<void> {
  const { storeId, claimIds, now, recentSearchSucceeded } = input;
  await database.transaction(async (transaction) => {
    for (let offset = 0; offset < claimIds.length; offset += INSERT_BATCH_SIZE) {
      const batch = claimIds.slice(offset, offset + INSERT_BATCH_SIZE);
      await transaction
        .insert(marketplaceClaimSweepWork)
        .values(
          batch.map((externalClaimId, index) => ({
            storeConnectionId: storeId,
            externalClaimId,
            queuedAt: new Date(now.getTime() + offset + index),
            retryAt: now,
          })),
        )
        .onConflictDoNothing();
    }
    if (recentSearchSucceeded) {
      await transaction
        .update(storeConnections)
        .set({ claimSweepSearchedAt: now, updatedAt: storeConnections.updatedAt })
        .where(
          and(
            eq(storeConnections.id, storeId),
            or(
              isNull(storeConnections.claimSweepSearchedAt),
              lt(storeConnections.claimSweepSearchedAt, now),
            ),
          ),
        );
    }
  });
}

type SweepWork = typeof marketplaceClaimSweepWork.$inferSelect;

export async function listClaimSweepWork(
  database: Database,
  input: { storeId: string; now: Date; limit: number },
): Promise<SweepWork[]> {
  return await database
    .select()
    .from(marketplaceClaimSweepWork)
    .where(
      and(
        eq(marketplaceClaimSweepWork.storeConnectionId, input.storeId),
        lte(marketplaceClaimSweepWork.retryAt, input.now),
      ),
    )
    .orderBy(
      asc(marketplaceClaimSweepWork.queuedAt),
      asc(marketplaceClaimSweepWork.externalClaimId),
    )
    .limit(input.limit);
}

export async function settleClaimSweepWork(
  database: Database,
  work: SweepWork,
  retryAt: Date | null,
): Promise<void> {
  const current = and(
    eq(marketplaceClaimSweepWork.storeConnectionId, work.storeConnectionId),
    eq(marketplaceClaimSweepWork.externalClaimId, work.externalClaimId),
    eq(marketplaceClaimSweepWork.queuedAt, work.queuedAt),
    eq(marketplaceClaimSweepWork.retryAt, work.retryAt),
  );
  if (retryAt === null) {
    await database.delete(marketplaceClaimSweepWork).where(current);
    return;
  }
  await database
    .update(marketplaceClaimSweepWork)
    .set({ retryAt, queuedAt: retryAt })
    .where(current);
}
