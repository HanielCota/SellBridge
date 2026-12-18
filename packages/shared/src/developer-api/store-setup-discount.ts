/** Shopee refuses a discount that starts less than an hour from now; five minutes of margin. */
const START_DELAY_MS = 65 * 60_000;
/** Shopee refuses a discount of 180 days or more. */
const DURATION_MS = 179 * 24 * 60 * 60_000;

/** The start and end of a store setup discount, in the seconds Shopee expects. */
export function storeSetupDiscountWindow(now: Date) {
  const start = now.getTime() + START_DELAY_MS;
  return {
    startTime: Math.floor(start / 1000),
    endTime: Math.floor((start + DURATION_MS) / 1000),
  };
}

/**
 * The promotion price of a Shopee price in reais, rounded down to the cent. `null` when the
 * discount would not lower the price (a price of a few cents), which Shopee refuses.
 */
export function storeSetupDiscountPrice(originalPrice: number, discountPercent: number) {
  const cents = Math.round(originalPrice * 100);
  const discounted = Math.floor((cents * (100 - discountPercent)) / 100);
  if (discounted <= 0 || discounted >= cents) {
    return null;
  }
  return discounted / 100;
}
