/** A product of the setup as the discount sees it: its listing state and Shopee item id. */
export interface DiscountTarget {
  status: "pending" | "publishing" | "published" | "error" | "paused";
  externalId: string | null;
}

/** Past this, a product still publishing is taken as stuck and the discount gives up. */
export const DISCOUNT_WAIT_LIMIT_MS = 2 * 24 * 60 * 60_000;

/**
 * What the products allow now: wait while any is still publishing, else the distinct Shopee
 * items to discount (grouped sizes share one item). Failed products are left out.
 */
export function discountItemsOf(
  targets: readonly DiscountTarget[],
): { kind: "wait" } | { kind: "ready"; itemIds: number[] } {
  if (targets.some(({ status }) => status === "pending" || status === "publishing")) {
    return { kind: "wait" };
  }
  const itemIds = targets.flatMap(({ status, externalId }) => {
    const itemId = Number(externalId);
    return (status === "published" || status === "paused") && Number.isSafeInteger(itemId)
      ? [itemId]
      : [];
  });
  return { kind: "ready", itemIds: [...new Set(itemIds)].filter((itemId) => itemId > 0) };
}

/** Already in this discount: what a retry after a partial run gets back for the items it sent. */
const ALREADY_ADDED = new Set(["discount.item_in_promotion", "discount.model_in_promotion"]);

/**
 * The run's result. Completed when any item is in the discount now (the others keep their
 * reason); failed with Shopee's reason when none is.
 */
export function discountOutcome(
  added: number,
  failures: readonly { error: string }[],
): { state: "completed" | "failed"; error: string | null } {
  const refused = failures.filter(({ error }) => !ALREADY_ADDED.has(error));
  const inDiscount = added > 0 || refused.length < failures.length;
  if (inDiscount) {
    return { state: "completed", error: refused[0]?.error ?? null };
  }
  return { state: "failed", error: refused[0]?.error ?? "no_discountable_items" };
}
