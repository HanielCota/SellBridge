import type { LosingListing, ResumeCandidate } from "@sellbridge/database/repositories";
import { feeChannelOf } from "@sellbridge/shared/channel-fees";
import { priceFloorProblemOnChannels } from "@sellbridge/shared/fee-model";
import { feeScheduleFrom } from "@/features/reports/fee-schedule";
import { environment } from "@/lib/server/environment";
import { withResellerPrices } from "@/features/supplier-payments/reseller-price.server";
import { readMercadoLivreRates } from "./mercado-livre-rates.server";

/** Why the listing's price would lose money on one of its marketplaces; null when it pays. */
async function priceFloorProblemOf(tenantId: string, candidate: ResumeCandidate) {
  const live = await readMercadoLivreRates(tenantId, {
    productId: candidate.productId,
    storeIds: candidate.storeIds,
  });
  return priceFloorProblemOnChannels(
    candidate.priceCents,
    {
      costCents: candidate.costCents,
      weightGrams: candidate.weightGrams,
      mercadoLivreRates: live?.rates ?? null,
    },
    feeScheduleFrom(environment),
    candidate.marketplaces.map(feeChannelOf),
  );
}

/**
 * One tenant's listings split by the price floor, the same rule creating and repricing apply:
 * resuming a paused listing and pausing a live one after a cost rise read it alike.
 */
export async function splitByPriceFloor(
  tenantId: string,
  rawCandidates: readonly ResumeCandidate[],
): Promise<{ paying: string[]; losing: LosingListing[] }> {
  // The floor counts what the reseller pays the supplier, the payment fee inside.
  const candidates = await withResellerPrices(rawCandidates);
  const paying: string[] = [];
  const losing: LosingListing[] = [];
  // One listing at a time: each may ask Mercado Livre for its rates.
  for (const candidate of candidates) {
    const problem = await priceFloorProblemOf(tenantId, candidate);
    if (problem === null) {
      paying.push(candidate.listingId);
      continue;
    }
    losing.push({ listingId: candidate.listingId, title: candidate.title, problem });
  }
  return { paying, losing };
}
