import {
  findLiveListingsOfProducts,
  type LiveListing,
  type LosingListing,
  pauseListingsLosingMoney,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { splitByPriceFloor } from "./price-floor-split.server";

/** How many live listings a new cost would put at a loss, and of how many resellers. */
export interface CostRiseLoss {
  listings: number;
  resellers: number;
}

/** The live listings of the products whose price would lose money, by reseller. */
async function losingByTenant(live: readonly LiveListing[]): Promise<Map<string, LosingListing[]>> {
  const byTenant = new Map<string, LiveListing[]>();
  for (const listing of live) {
    const group = byTenant.get(listing.tenantId);
    if (group === undefined) {
      byTenant.set(listing.tenantId, [listing]);
      continue;
    }
    group.push(listing);
  }
  const losing = new Map<string, LosingListing[]>();
  for (const [tenantId, listings] of byTenant) {
    const split = await splitByPriceFloor(tenantId, listings);
    if (split.losing.length > 0) {
      losing.set(tenantId, split.losing);
    }
  }
  return losing;
}

/**
 * What saving `costCents` on the product would do to the resellers' live listings: how many
 * would sell at a loss, by the same floor that pauses them once the cost is saved.
 */
export async function costRiseLoss(productId: string, costCents: number): Promise<CostRiseLoss> {
  const live = await findLiveListingsOfProducts(database, [productId]);
  const atNewCost = live.map((listing) => ({ ...listing, costCents }));
  const losing = await losingByTenant(atNewCost);
  let listings = 0;
  for (const tenantListings of losing.values()) {
    listings += tenantListings.length;
  }
  return { listings, resellers: losing.size };
}

/**
 * After the products' cost changed: every reseller's live listing whose price now loses money is
 * paused, and its workspace told (bell and e-mail), so no sale goes out at a loss unnoticed
 * (Guilherme, 19/12/2026). Runs after the save committed; a failure is logged, never undoes it.
 */
export async function pauseListingsLosingMoneyAfterCostChange(
  productIds: readonly string[],
): Promise<number> {
  if (productIds.length === 0) {
    return 0;
  }
  try {
    const live = await findLiveListingsOfProducts(database, productIds);
    let paused = 0;
    for (const [tenantId, losing] of await losingByTenant(live)) {
      paused += await pauseListingsLosingMoney(database, tenantId, losing, "supplier_cost");
    }
    return paused;
  } catch (error) {
    logger.error("listing.loss_pause_failed", { products: productIds.length, error });
    return 0;
  }
}
