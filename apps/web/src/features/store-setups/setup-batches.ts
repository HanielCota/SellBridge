/**
 * Products handled together in one step of an automatic setup. The AI answer budget
 * (`max_tokens`, at most 50 suggestions) was sized for the five-product approval plan, and five
 * Shopee calls at a time stay within the shop's rate; a twenty-product plan runs in batches.
 */
export const SETUP_BATCH_SIZE = 5;

export function setupBatches<Item>(items: readonly Item[]): Item[][] {
  const batches: Item[][] = [];
  for (let start = 0; start < items.length; start += SETUP_BATCH_SIZE) {
    batches.push(items.slice(start, start + SETUP_BATCH_SIZE));
  }
  return batches;
}
