import { type FeeSchedule } from "@sellbridge/shared/fee-model";
import { formatCents } from "@sellbridge/shared/money";
import { LISTING_MAX_PRICE_CENTS } from "@sellbridge/shared/schemas";
import { estimateProfit, minimumPrice, type ProductCost, type SaleChannels } from "./profit";

/** Under the price field: what the filled price is, and the supplier's as plain information. */
export function priceNote({
  priceCents,
  recommendedCents,
  suggestedCents,
}: {
  readonly priceCents: number | null;
  /** Null when no price keeps the opening margin on the chosen stores. */
  readonly recommendedCents: number | null;
  readonly suggestedCents: number;
}): string {
  const supplier = `O fornecedor sugere ${formatCents(suggestedCents)}.`;
  return recommendedCents !== null && priceCents === recommendedCents
    ? `Este é o preço recomendado. ${supplier}`
    : supplier;
}

/** What she earns on each sale; "cerca de" while the fees or the shipping are an estimate. */
export function earningsNote(profitCents: number, isApproximate: boolean): string {
  return `Você ganha ${isApproximate ? "cerca de " : ""}${formatCents(profitCents)} em cada venda`;
}

/**
 * The lowest price that pays on every chosen channel at once. The highest of the channels' own
 * minimums may not: Shopee's R$ 49,05 falls in a range where Mercado Livre charges more shipping.
 */
function lowestPayingPrice(
  product: ProductCost,
  schedule: FeeSchedule,
  channels: SaleChannels,
): number | null {
  const start = minimumPrice(product, schedule, channels);
  if (start === null) {
    return null;
  }
  for (let priceCents = start; priceCents <= LISTING_MAX_PRICE_CENTS; priceCents += 1) {
    const estimate = estimateProfit(priceCents, product, schedule, channels);
    const keptCents = priceCents * schedule.minimumMarginPercent;
    if (estimate !== null && estimate.profitCents * 100 >= keptCents) {
      return priceCents;
    }
  }
  return null;
}

/** The lowest price that pays on every chosen channel, in words; null when no price does. */
export function lossWarning(
  product: ProductCost,
  schedule: FeeSchedule,
  channels: SaleChannels,
): string | null {
  const lowest = lowestPayingPrice(product, schedule, channels);
  if (lowest === null) {
    return null;
  }
  return `Com esse preço você perde dinheiro. Cobre pelo menos ${formatCents(lowest)}.`;
}
