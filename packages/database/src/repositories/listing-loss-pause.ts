import type { ListingPauseReason } from "@sellbridge/shared/listing-pause-reasons";
import { logger } from "@sellbridge/shared/logger";
import { listingLossPausedContent } from "@sellbridge/shared/notification-events";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { listings, listingTargets, storeConnections, supplierProducts } from "../schema/index.ts";
import type { ResumeCandidate } from "./listing-resume.ts";
import { clipText, notifyWorkspace } from "./notification-producers.ts";
import { productWeightGrams } from "./sql/product-weight.ts";

/** A listing selling on some store, with what its price must pay there (see `ResumeCandidate`). */
export interface LiveListing extends ResumeCandidate {
  tenantId: string;
}

/** A listing whose price no longer pays, with the floor check's words for the reseller. */
export interface LosingListing {
  listingId: string;
  title: string;
  /** What the floor check said, such as the lowest price that pays. */
  problem: string;
}

const BELOW_PRICE_FLOOR: ListingPauseReason = "price_below_floor";
const TITLE_LENGTH = 80;
const ADVICE_LENGTH = 900;

/**
 * The current cost of the supplier's products asked, of every product of one of its grid models,
 * or of its whole catalog when neither is given, by product id: read before a save, it tells which
 * costs the save raised.
 */
export async function findSupplierProductCosts(
  database: Database,
  scope: { supplierId: string; productIds?: readonly string[]; modelId?: string },
): Promise<Map<string, number>> {
  const productIds = scope.productIds ?? [];
  const conditions = [
    productIds.length === 0 ? undefined : inArray(supplierProducts.id, [...productIds]),
    scope.modelId === undefined ? undefined : eq(supplierProducts.modelId, scope.modelId),
  ].filter((condition) => condition !== undefined);
  const rows = await database
    .select({ id: supplierProducts.id, costCents: supplierProducts.costCents })
    .from(supplierProducts)
    .where(
      and(
        eq(supplierProducts.supplierId, scope.supplierId),
        conditions.length === 0 ? undefined : or(...conditions),
      ),
    );
  return new Map(rows.map((row) => [row.id, row.costCents]));
}

/** The products whose cost went up since `before`; one missing there is new and never sold. */
export function productsWithRaisedCost(
  before: ReadonlyMap<string, number>,
  after: readonly { id: string; costCents: number }[],
): string[] {
  return after.flatMap((product) => {
    const previous = before.get(product.id);
    return previous !== undefined && product.costCents > previous ? [product.id] : [];
  });
}

/**
 * Every reseller's listing of the products that is live on at least one store, with the stores
 * and marketplaces it is live on: the ones a cost change can turn into a loss.
 */
export async function findLiveListingsOfProducts(
  database: Database,
  productIds: readonly string[],
): Promise<LiveListing[]> {
  if (productIds.length === 0) {
    return [];
  }
  return database
    .select({
      tenantId: listings.tenantId,
      listingId: listings.id,
      title: listings.title,
      productId: listings.supplierProductId,
      supplierId: supplierProducts.supplierId,
      priceCents: listings.priceCents,
      costCents: supplierProducts.costCents,
      weightGrams: productWeightGrams,
      storeIds: sql<string[]>`array_agg(distinct ${listingTargets.storeConnectionId}::text)`,
      marketplaces: sql<string[]>`array_agg(distinct ${storeConnections.marketplace}::text)`,
    })
    .from(listings)
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .innerJoin(listingTargets, eq(listingTargets.listingId, listings.id))
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(
      and(
        inArray(listings.supplierProductId, [...productIds]),
        eq(listingTargets.status, "published"),
      ),
    )
    .groupBy(listings.id, supplierProducts.id);
}

/**
 * Pauses the tenant's live stores of listings that now sell at a loss, with the reason the card
 * and the bell show, and e-mails the workspace once per listing paused. A price edit that pays
 * again resumes them (`updateListingPrice`). Returns how many stores were paused.
 */
export async function pauseListingsLosingMoney(
  database: Database,
  tenantId: string,
  losing: readonly LosingListing[],
): Promise<number> {
  if (losing.length === 0) {
    return 0;
  }
  return await database.transaction(async (transaction) => {
    const paused = await transaction
      .update(listingTargets)
      .set({ status: "paused", pauseReason: BELOW_PRICE_FLOOR })
      .where(
        and(
          eq(listingTargets.tenantId, tenantId),
          inArray(
            listingTargets.listingId,
            losing.map(({ listingId }) => listingId),
          ),
          eq(listingTargets.status, "published"),
        ),
      )
      .returning({ listingId: listingTargets.listingId, at: listingTargets.updatedAt });
    const pausedListings = new Map(paused.map((row) => [row.listingId, row.at]));
    for (const listing of losing) {
      const at = pausedListings.get(listing.listingId);
      if (at === undefined) {
        continue;
      }
      await notifyWorkspace(transaction, {
        tenantId,
        event: "listing_loss_paused",
        dedupeKey: `listing:${listing.listingId}:loss-paused:${at.toISOString()}`,
        content: listingLossPausedContent({
          listingTitle: clipText(listing.title, TITLE_LENGTH),
          priceAdvice: clipText(listing.problem, ADVICE_LENGTH),
        }),
      });
    }
    logger.info("listing.paused_at_loss", {
      tenantId,
      listings: pausedListings.size,
      stores: paused.length,
    });
    return paused.length;
  });
}
