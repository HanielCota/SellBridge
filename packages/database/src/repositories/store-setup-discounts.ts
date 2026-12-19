import { and, asc, eq, isNull, lte, or } from "drizzle-orm";
import type { Database } from "../client.ts";
import { developerStoreSetups } from "../schema/index.ts";
import type { DeveloperStoreSetup } from "./developer-store-setups.ts";

/** Setups whose shop discount waits to be created (or retried). */
export async function findDueStoreSetupDiscounts(database: Database, now: Date) {
  return database
    .select({ id: developerStoreSetups.id })
    .from(developerStoreSetups)
    .where(
      and(
        eq(developerStoreSetups.discountState, "queued"),
        or(
          isNull(developerStoreSetups.discountRetryAt),
          lte(developerStoreSetups.discountRetryAt, now),
        ),
      ),
    )
    .orderBy(asc(developerStoreSetups.approvedAt))
    .limit(10);
}

/** Leases one discount to this worker run; null when another run took it first. */
export async function claimStoreSetupDiscount(
  database: Database,
  id: string,
  now: Date,
  leaseUntil: Date,
) {
  const [row] = await database
    .update(developerStoreSetups)
    .set({ discountRetryAt: leaseUntil })
    .where(
      and(
        eq(developerStoreSetups.id, id),
        eq(developerStoreSetups.discountState, "queued"),
        or(
          isNull(developerStoreSetups.discountRetryAt),
          lte(developerStoreSetups.discountRetryAt, now),
        ),
      ),
    )
    .returning();
  return row ?? null;
}

/** Keeps the Shopee discount as soon as it exists: a retry must not create a second one. */
export async function saveStoreSetupDiscountId(
  database: Database,
  setup: DeveloperStoreSetup,
  discountId: string,
) {
  await database
    .update(developerStoreSetups)
    .set({ discountId })
    .where(and(eq(developerStoreSetups.id, setup.id), isNull(developerStoreSetups.discountId)));
}

/**
 * Records the outcome of a leased run. `countsAsAttempt: false` is for "products still
 * publishing": waiting is not a failure.
 */
export async function finishStoreSetupDiscount(
  database: Database,
  setup: DeveloperStoreSetup,
  result: Pick<DeveloperStoreSetup, "discountState" | "discountError" | "discountRetryAt">,
  countsAsAttempt = true,
) {
  const claimedUntil = setup.discountRetryAt;
  if (claimedUntil === null) {
    return;
  }
  await database
    .update(developerStoreSetups)
    .set({
      ...result,
      discountAttempts: setup.discountAttempts + (countsAsAttempt ? 1 : 0),
    })
    .where(
      and(
        eq(developerStoreSetups.id, setup.id),
        eq(developerStoreSetups.discountState, "queued"),
        eq(developerStoreSetups.discountRetryAt, claimedUntil),
      ),
    );
}
