import type { Database } from "@sellbridge/database";
import {
  findLiveListingsPage,
  type LiveListing,
  notifyMarketplaceFeeRise,
  pauseListingsLosingMoney,
} from "@sellbridge/database/repositories";
import type { MercadoLivreRatesReader, MercadoLivreRatesReading } from "@sellbridge/marketplaces";
import { BRAZIL_TIME_ZONE, brazilDay, brazilMidnight } from "@sellbridge/shared/brazil-time";
import {
  channelSaleFees,
  type FeeChannel,
  feeChannelOf,
  totalChannelFeeCents,
} from "@sellbridge/shared/channel-fees";
import {
  type FeeSchedule,
  type MercadoLivreStoreRates,
  priceFloorProblemOnChannels,
} from "@sellbridge/shared/fee-model";
import { logger } from "@sellbridge/shared/logger";
import { isFeeRise } from "../lib/marketplace-fee-rise.ts";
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
  /** Listings still paying whose Mercado Livre fee went up since the last check. */
  feeRaised: number;
  /** Listings Mercado Livre did not answer for: never paused on an estimate. */
  unanswered: number;
}

function emptySummary(): MarketplaceFeeCheckSummary {
  return { checked: 0, losing: 0, feeRaised: 0, unanswered: 0 };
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
): Promise<MercadoLivreRatesReading | null> {
  const reading = await dependencies.readRates(listing.tenantId, {
    productId: listing.productId,
    storeIds: listing.storeIds,
    itemIds: listing.itemIds,
    readSince,
  });
  if (reading === null || reading.incomplete) {
    return null;
  }
  return reading.liveCommission && reading.liveShipping ? reading : null;
}

/** Whether a sale at the listing's price pays Mercado Livre more than at the last check. */
function feeRose(
  listing: LiveListing,
  reading: MercadoLivreRatesReading,
  schedule: FeeSchedule,
): boolean {
  if (reading.previousRates === undefined) {
    return false;
  }
  const feeAt = (rates: MercadoLivreStoreRates) =>
    totalChannelFeeCents(
      channelSaleFees("mercado_livre", listing.priceCents, {
        mercadoLivreCommissionBasisPoints: rates.commissionBasisPoints,
        weightGrams: listing.weightGrams ?? schedule.defaultWeightGrams,
        mercadoLivreShippingBands: rates.shippingBands,
      }),
    );
  return isFeeRise({ beforeCents: feeAt(reading.previousRates), nowCents: feeAt(reading.rates) });
}

/** Where the listing sells and the month's check applies: Shopee is checked at each sale. */
function checkedChannels(listing: LiveListing): FeeChannel[] {
  const channels = new Set(listing.marketplaces.map(feeChannelOf));
  channels.delete("shopee");
  return [...channels];
}

interface ListingVerdict {
  problem: string | null;
  answered: boolean;
  feeRaised: boolean;
}

async function checkListing(
  dependencies: MarketplaceFeeCheckDependencies,
  listing: LiveListing,
  readSince: Date,
): Promise<ListingVerdict> {
  const channels = checkedChannels(listing);
  const onMercadoLivre = channels.includes("mercado_livre");
  const reading = onMercadoLivre ? await confirmedRates(dependencies, listing, readSince) : null;
  const rates = reading?.rates ?? null;
  const answered = !onMercadoLivre || reading !== null;
  const problem = priceFloorProblemOnChannels(
    listing.priceCents,
    { costCents: listing.costCents, weightGrams: listing.weightGrams, mercadoLivreRates: rates },
    dependencies.schedule,
    answered ? channels : channels.filter((channel) => channel !== "mercado_livre"),
  );
  const feeRaised = reading !== null && feeRose(listing, reading, dependencies.schedule);
  return { problem, answered, feeRaised };
}

/** The listings the check covers, with the cost each reseller pays, the payment fee inside. */
async function atResellerCost(
  dependencies: MarketplaceFeeCheckDependencies,
  page: readonly LiveListing[],
): Promise<LiveListing[]> {
  const listings = page.filter((listing) => checkedChannels(listing).length > 0);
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
 * that sell at a loss and telling their resellers. One that still pays under a higher Mercado
 * Livre fee stays on sale, and its reseller hears of the rise once. Mercado Livre is asked for
 * its fees and TikTok Shop is priced on the fee table in the code. Shopee stays out: its real fee
 * comes with each sale (Guilherme, 23/12/2026).
 */
export function createMarketplaceFeeCheckProcessor(dependencies: MarketplaceFeeCheckDependencies) {
  const now = dependencies.now ?? (() => new Date());

  async function checkPage(page: readonly LiveListing[], readSince: Date) {
    const summary = emptySummary();
    // One listing at a time: each may ask Mercado Livre, under its store's quota.
    for (const listing of await atResellerCost(dependencies, page)) {
      if (dependencies.stopSignal?.aborted === true) {
        break;
      }
      const { problem, answered, feeRaised } = await checkListing(dependencies, listing, readSince);
      const { listingId, title, tenantId } = listing;
      summary.checked += 1;
      summary.unanswered += answered ? 0 : 1;
      if (problem === null && feeRaised) {
        summary.feeRaised += 1;
        await notifyMarketplaceFeeRise(dependencies.database, {
          tenantId,
          channel: "mercado_livre",
          change: brazilDay(readSince).slice(0, 7),
        });
      }
      if (problem === null) {
        continue;
      }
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
    const total = emptySummary();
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
      total.feeRaised += summary.feeRaised;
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
