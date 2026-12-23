import { conflictError } from "@sellbridge/shared/errors";
import { CLOSED_LISTING_REASON } from "@sellbridge/shared/listing-rules";
import { and, eq, inArray, isNotNull, notExists, or } from "drizzle-orm";
import type { Database, DatabaseExecutor, Transaction } from "../client.ts";
import { listings, listingTargets } from "../schema/index.ts";

/**
 * Takes the ended publications of these products out of these stores, so a new publication takes
 * their place. A Shopee ad is one item with all its colours, so it leaves whole. They never went
 * out: nothing is removed from the marketplace. Call it with the stores already locked.
 */
export async function removeClosedListings(
  transaction: Transaction,
  tenantId: string,
  productIds: readonly string[],
  storeConnectionIds: readonly string[],
): Promise<void> {
  if (productIds.length === 0 || storeConnectionIds.length === 0) {
    return;
  }

  const closedInStores = and(
    eq(listingTargets.tenantId, tenantId),
    inArray(listingTargets.storeConnectionId, [...storeConnectionIds]),
    isNotNull(listingTargets.closedAt),
  );
  const replaced = await transaction
    .select({ id: listingTargets.id, groupId: listingTargets.shopeeGroupId })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .where(and(closedInStores, inArray(listings.supplierProductId, [...productIds])));

  if (replaced.length === 0) {
    return;
  }

  const removed = await transaction
    .delete(listingTargets)
    .where(
      and(
        closedInStores,
        or(
          inArray(
            listingTargets.id,
            replaced.map(({ id }) => id),
          ),
          inArray(
            listingTargets.shopeeGroupId,
            replaced.flatMap(({ groupId }) => groupId ?? []),
          ),
        ),
      ),
    )
    .returning({ listingId: listingTargets.listingId });
  await transaction.delete(listings).where(
    and(
      eq(listings.tenantId, tenantId),
      inArray(
        listings.id,
        removed.map(({ listingId }) => listingId),
      ),
      notExists(
        transaction
          .select({ id: listingTargets.id })
          .from(listingTargets)
          .where(eq(listingTargets.listingId, listings.id)),
      ),
    ),
  );
}

/**
 * Ends again a closed publication something put back in the queue: a site still on the previous
 * version during a deploy does not know it is closed.
 */
export async function endReopenedTarget(
  database: Database,
  target: { id: string; tenantId: string; shopeeGroupId: string | null },
): Promise<void> {
  await database
    .update(listingTargets)
    .set({ status: "error", errorReason: CLOSED_LISTING_REASON, errorFixedBy: null })
    .where(
      and(
        eq(listingTargets.tenantId, target.tenantId),
        target.shopeeGroupId === null
          ? eq(listingTargets.id, target.id)
          : eq(listingTargets.shopeeGroupId, target.shopeeGroupId),
        eq(listingTargets.status, "pending"),
        isNotNull(listingTargets.closedAt),
      ),
    );
}

/**
 * A retry that found nothing to publish says why when the listing was ended for good.
 *
 * @throws {AppError} CONFLICT when any of the listings has an ended publication.
 */
export async function assertNoneClosed(
  executor: DatabaseExecutor,
  tenantId: string,
  listingIds: readonly string[],
): Promise<void> {
  const [closed] = await executor
    .select({ id: listingTargets.id })
    .from(listingTargets)
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        inArray(listingTargets.listingId, [...listingIds]),
        isNotNull(listingTargets.closedAt),
      ),
    )
    .limit(1);

  if (closed !== undefined) {
    throw conflictError(CLOSED_LISTING_REASON);
  }
}
