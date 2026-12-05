import { type FeeSchedule, priceFloorProblemOnChannels } from "@sellbridge/shared/fee-model";
import { type ProductCost, type SaleChannels, shelfPriceForMargin } from "./profit";

/** Decision of 04/12/2026: every new listing opens on this margin, the supplier's price a tap away. */
export const OPENING_MARGIN_PERCENT = 30;

/** How the reseller set the price: one of the two ready prices, or typed by hand. */
export type PriceChoice = "margin" | "suggested" | "custom";

export interface PriceOption {
  readonly choice: Exclude<PriceChoice, "custom">;
  readonly priceCents: number;
}

/**
 * The ready prices the screen offers, "Margem 30%" first: a price that would not keep the 30%
 * on every chosen channel, or that the server would refuse, is left out.
 */
export function readyPrices(
  product: ProductCost & { suggestedPriceCents: number },
  schedule: FeeSchedule,
  channels: SaleChannels,
): PriceOption[] {
  const options: PriceOption[] = [];
  const marginPrice = shelfPriceForMargin(product, OPENING_MARGIN_PERCENT, schedule, channels);
  if (marginPrice !== null) {
    options.push({ choice: "margin", priceCents: marginPrice });
  }
  const suggestedKeepsFloor =
    priceFloorProblemOnChannels(product.suggestedPriceCents, product, schedule, channels) === null;
  if (suggestedKeepsFloor) {
    options.push({ choice: "suggested", priceCents: product.suggestedPriceCents });
  }
  return options;
}

/** The price a new listing opens on: the first ready price, or the supplier's when none fits. */
export function openingPrice(
  product: ProductCost & { suggestedPriceCents: number },
  schedule: FeeSchedule,
  channels: SaleChannels,
): { choice: PriceChoice; priceCents: number } {
  const [first] = readyPrices(product, schedule, channels);
  if (first === undefined) {
    return { choice: "custom", priceCents: product.suggestedPriceCents };
  }
  return first;
}
