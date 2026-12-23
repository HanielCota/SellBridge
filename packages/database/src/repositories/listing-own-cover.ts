import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { isCoverChoiceNeeded } from "@sellbridge/shared/listing-ai";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { listings, listingTargets, supplierProducts } from "../schema/index.ts";

/**
 * Puts the reseller's own photo as the cover of a listing that stopped waiting for the AI one;
 * the other photos stay. The stores stay locked until the change commits, so a second click finds
 * the listing already on its way.
 *
 * @throws {AppError} NOT_FOUND when the listing is not the tenant's.
 * @throws {AppError} CONFLICT when no store of it is waiting for a cover.
 */
export async function putOwnCoverOnListing(
  database: Database,
  tenantId: string,
  input: { listingId: string; productId: string; coverUrl: string },
): Promise<void> {
  await database.transaction(async (transaction) => {
    const [listing] = await transaction
      .select({ own: listings.imageUrls, supplier: supplierProducts.imageUrls })
      .from(listings)
      .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
      .where(
        and(
          eq(listings.tenantId, tenantId),
          eq(listings.id, input.listingId),
          eq(listings.supplierProductId, input.productId),
        ),
      );

    if (listing === undefined) {
      throw notFoundError("Publicação não encontrada. Atualize a lista de publicações.");
    }

    const targets = await transaction
      .select({ status: listingTargets.status, errorReason: listingTargets.errorReason })
      .from(listingTargets)
      .where(
        and(eq(listingTargets.tenantId, tenantId), eq(listingTargets.listingId, input.listingId)),
      )
      .for("update");
    const isWaiting = targets.some(
      ({ status, errorReason }) => status === "error" && isCoverChoiceNeeded(errorReason),
    );

    if (!isWaiting) {
      throw conflictError("Este anúncio não está mais esperando a capa. Atualize a página.");
    }

    await transaction
      .update(listings)
      .set({ imageUrls: [input.coverUrl, ...(listing.own ?? listing.supplier).slice(1)] })
      .where(and(eq(listings.tenantId, tenantId), eq(listings.id, input.listingId)));
  });
}

/** The tenant's listing covers whose link contains `pathFragment` (its folder of own covers). */
export async function listOwnCoverLinks(
  database: Database,
  tenantId: string,
  pathFragment: string,
): Promise<string[]> {
  const cover = sql<string>`${listings.imageUrls}[1]`;
  const rows = await database
    .select({ cover })
    .from(listings)
    .where(and(eq(listings.tenantId, tenantId), sql`strpos(${cover}, ${pathFragment}) > 0`));
  return rows.map((row) => row.cover);
}
