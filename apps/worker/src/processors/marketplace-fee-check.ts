import type { Database } from "@sellbridge/database";
import {
  findLiveListingsPage,
  type LiveListing,
  pauseListingsLosingMoney,
} from "@sellbridge/database/repositories";
import type { MercadoLivreRatesReader } from "@sellbridge/marketplaces";
import { BRAZIL_TIME_ZONE, brazilDay, brazilMidnight } from "@sellbridge/shared/brazil-time";
import { type FeeChannel, feeChannelOf } from "@sellbridge/shared/channel-fees";
import {
  type FeeSchedule,
  type MercadoLivreStoreRates,
  priceFloorProblemOnChannels,
} from "@sellbridge/shared/fee-model";
import { logger } from "@sellbridge/shared/logger";
import type { ReadResellerPricing } from "../lib/reseller-pricing.ts";

export const MARKETPLACE_FEE_CHECK_JOB = "check-marketplace-fees";

/**
 * Day 1 of each month, at 4 am in Brazil (Guilherme, 22/12/2026). Days 2 and 3 ask only for what
 * the marketplace left unanswered: one outage must not put the check off for a month.
 */
export const MARKETPLACE_FEE_CHECK_SCHEDULE = { pattern: "0 4 1-3 * *", tz: BRAZIL_TIME_ZONE };

const LISTINGS_PER_PAGE = 100;

export interface MarketplaceFeeCheckDependencies {
  database: Database;
  schedule: FeeSchedule;
  readRates: MercadoLivreRatesReader;
  readResellerPricing: ReadResellerPricing;
  /** Takes the paused listings off the marketplaces now instead of at the next scheduled sync. */
  requestStockSync: () => Promise<void>;
  /** Aborted when the worker stops: the next run goes on, since answers already read are kept. */
  stopSignal?: AbortSignal;
  now?: () => Date;
}

export interface MarketplaceFeeCheckSummary {
  checked: number;
  losing: number;
  /** Listings Mercado Livre did not answer for: never paused on an estimate. */
  unanswered: number;
}

/** Midnight in Brazil of the month's first day: an answer read before it is asked again. */
function startOfMonth(now: Date): Date {
  return brazilMidnight(`${brazilDay(now).slice(0, 7)}-01`);
}

/** Mercado Livre's own rates for the listing; null when any of them would be a guess. */
async function confirmedRates(
  dependencies: MarketplaceFeeCheckDependencies,
  listing: LiveListing,
  readSince: Date,
): Promise<MercadoLivreStoreRates | null> {
  const reading = await dependencies.readRates(listing.tenantId, {
    productId: listing.productId,
    storeIds: listing.storeIds,
    readSince,
  });
  if (reading === null || reading.incomplete || !reading.liveCommission) {
    return null;
  }
  return reading.rates;
}

interface ListingVerdict {
  problem: string | null;
  answered: boolean;
}

async function checkListing(
  dependencies: MarketplaceFeeCheckDependencies,
  listing: LiveListing,
  readSince: Date,
): Promise<ListingVerdict> {
  const channels: FeeChannel[] = [...new Set(listing.marketplaces.map(feeChannelOf))];
  const onMercadoLivre = channels.includes("mercado_livre");
  const rates = onMercadoLivre ? await confirmedRates(dependencies, listing, readSince) : null;
  const answered = !onMercadoLivre || rates !== null;
  const problem = priceFloorProblemOnChannels(
    listing.priceCents,
    { costCents: listing.costCents, weightGrams: listing.weightGrams, mercadoLivreRates: rates },
    dependencies.schedule,
    answered ? channels : channels.filter((channel) => channel !== "mercado_livre"),
  );
  return { problem, answered };
}

/** The listings with the cost each reseller pays, the payment fee inside. */
async function atResellerCost(
  dependencies: MarketplaceFeeCheckDependencies,
  listings: readonly LiveListing[],
): Promise<LiveListing[]> {
  const priceOf = await dependencies.readResellerPricing(
    listings.map((listing) => listing.supplierId),
  );
  return listings.map((listing) => ({
    ...listing,
    costCents: priceOf(listing.supplierId, listing.costCents),
  }));
}

/**
 * Checks every live listing's price against what its marketplaces charge now, pausing the ones
 * that sell at a loss and telling their resellers. Mercado Livre is asked for its fees; the other
 * channels are priced on the fee table in the code, which has nothing to ask.
 */
export function createMarketplaceFeeCheckProcessor(dependencies: MarketplaceFeeCheckDependencies) {
  const now = dependencies.now ?? (() => new Date());

  async function checkPage(page: readonly LiveListing[], readSince: Date) {
    const summary: MarketplaceFeeCheckSummary = { checked: 0, losing: 0, unanswered: 0 };
    // One listing at a time: each may ask Mercado Livre, under its store's quota.
    for (const listing of await atResellerCost(dependencies, page)) {
      if (dependencies.stopSignal?.aborted === true) {
        break;
      }
      const { problem, answered } = await checkListing(dependencies, listing, readSince);
      summary.checked += 1;
      summary.unanswered += answered ? 0 : 1;
      if (problem === null) {
        continue;
      }
      const { listingId, title, tenantId } = listing;
      await pauseListingsLosingMoney(
        dependencies.database,
        tenantId,
        [{ listingId, title, problem }],
        "marketplace_fee",
      );
      summary.losing += 1;
    }
    return summary;
  }

  return async function processMarketplaceFeeCheck(): Promise<MarketplaceFeeCheckSummary> {
    const readSince = startOfMonth(now());
    const total: MarketplaceFeeCheckSummary = { checked: 0, losing: 0, unanswered: 0 };
    let afterId: string | null = null;
    while (dependencies.stopSignal?.aborted !== true) {
      const page: LiveListing[] = await findLiveListingsPage(dependencies.database, {
        afterId,
        limit: LISTINGS_PER_PAGE,
      });
      const last = page.at(-1);
      if (last === undefined) {
        break;
      }
      const summary = await checkPage(page, readSince);
      total.checked += summary.checked;
      total.losing += summary.losing;
      total.unanswered += summary.unanswered;
      afterId = last.listingId;
    }
    logger.info("marketplace_fee.check_run", { ...total });
    if (total.losing > 0) {
      await dependencies.requestStockSync();
    }
    return total;
  };
}
