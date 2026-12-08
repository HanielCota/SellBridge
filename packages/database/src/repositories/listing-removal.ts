import { notFoundError } from "@sellbridge/shared/errors";
import { and, count, eq, isNull } from "drizzle-orm";
import type { Database } from "../client.ts";
import { listings, listingTargets } from "../schema/index.ts";

/** Only a store where the publication is off the marketplace can be removed without touching it. */
const REMOVABLE_TARGET_STATUS = "error";

export interface RemovedListingStores {
  /** Stores the publication left; empty when none of them was off the marketplace. */
  removedTargets: number;
  /** Whether the listing itself went too, because no store was left. */
  listingRemoved: boolean;
}

/**
 * Removes a publication from the stores where it is off the marketplace (failed, or ended there),
 * so the product can be published to them again. Stores where it is live, paused or on its way are
 * kept, and so is a failed store whose item creation is in doubt: the item may be live there, and
 * the target is what lets "Reprocessar" find it instead of creating a second one. Orders it already received keep their history; when no store is left, the listing goes too.
 *
 * @throws {AppError} NOT_FOUND when the listing is not the tenant's.
 */
export async function removeListingOffMarketplace(
  database: Database,
  tenantId: string,
  listingId: string,
): Promise<RemovedListingStores> {
  return database.transaction(async (transaction) => {
    const [listing] = await transaction
      .select({ id: listings.id })
      .from(listings)
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .for("update");
    if (listing === undefined) {
      throw notFoundError("Publicação não encontrada. Atualize a lista de publicações.");
    }
    const removed = await transaction
      .delete(listingTargets)
      .where(
        and(
          eq(listingTargets.listingId, listingId),
          eq(listingTargets.tenantId, tenantId),
          eq(listingTargets.status, REMOVABLE_TARGET_STATUS),
          isNull(listingTargets.creationStartedAt),
        ),
      )
      .returning({ id: listingTargets.id });
    if (removed.length === 0) {
      return { removedTargets: 0, listingRemoved: false };
    }
    const [remaining] = await transaction
      .select({ total: count() })
      .from(listingTargets)
      .where(eq(listingTargets.listingId, listingId));
    if ((remaining?.total ?? 0) > 0) {
      return { removedTargets: removed.length, listingRemoved: false };
    }
    await transaction.delete(listings).where(eq(listings.id, listingId));
    return { removedTargets: removed.length, listingRemoved: true };
  });
}
