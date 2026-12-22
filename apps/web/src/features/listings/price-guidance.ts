import { type FeeSchedule, minimumPriceCents, onChannel } from "@sellbridge/shared/fee-model";
import { formatCents } from "@sellbridge/shared/money";
import { type ProductCost, type SaleChannels } from "./profit";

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

/** The lowest price that pays on every chosen channel, in words; null when no price does. */
export function lossWarning(
  product: ProductCost,
  schedule: FeeSchedule,
  channels: SaleChannels,
): string | null {
  const minimums = channels.map((channel) =>
    minimumPriceCents(product, onChannel(schedule, channel)),
  );
  const paying = minimums.filter((cents) => cents !== null);
  if (paying.length === 0 || paying.length < minimums.length) {
    return null;
  }
  return `Com esse preço você perde dinheiro. Cobre pelo menos ${formatCents(Math.max(...paying))}.`;
}
