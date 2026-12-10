import { notFoundError } from "@sellbridge/shared/errors";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { listings, shopeeProductCategories } from "../schema/index.ts";

/** The Shopee category the reseller picked for this product; null when she never picked one. */
export async function findShopeeProductCategory(
  database: Database,
  tenantId: string,
  supplierProductId: string,
): Promise<number | null> {
  const [row] = await database
    .select({ categoryId: shopeeProductCategories.categoryId })
    .from(shopeeProductCategories)
    .where(
      and(
        eq(shopeeProductCategories.tenantId, tenantId),
        eq(shopeeProductCategories.supplierProductId, supplierProductId),
      ),
    )
    .limit(1);
  return row?.categoryId ?? null;
}

/** Keeps the reseller's pick for the product, replacing an earlier one. */
export async function saveShopeeProductCategory(
  database: Database,
  tenantId: string,
  input: { supplierProductId: string; categoryId: number },
): Promise<void> {
  await database
    .insert(shopeeProductCategories)
    .values({ tenantId, ...input })
    .onConflictDoUpdate({
      target: [shopeeProductCategories.tenantId, shopeeProductCategories.supplierProductId],
      set: { categoryId: input.categoryId, updatedAt: sql`now()` },
    });
}

/**
 * Keeps the pick for the product a refused publication sells.
 *
 * @throws {AppError} not found when the publication is not the tenant's.
 */
export async function saveListingShopeeCategory(
  database: Database,
  tenantId: string,
  input: { listingId: string; categoryId: number },
): Promise<void> {
  const [listing] = await database
    .select({ supplierProductId: listings.supplierProductId })
    .from(listings)
    .where(and(eq(listings.tenantId, tenantId), eq(listings.id, input.listingId)))
    .limit(1);
  if (listing === undefined) {
    throw notFoundError("Publicação não encontrada. Atualize a lista de publicações.");
  }
  await saveShopeeProductCategory(database, tenantId, {
    supplierProductId: listing.supplierProductId,
    categoryId: input.categoryId,
  });
}
