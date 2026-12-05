/** Where the product on screen sits in the products picked together in the Catalog. */
export interface QueueStep {
  /** 1-based, as the screen says it: "Produto 2 de 5". */
  readonly position: number;
  readonly total: number;
  /** The product after this one; null on the last. */
  readonly nextProductId: string | null;
}

/**
 * The queue step of `productId`, or null when it is not publishing several products: no queue,
 * a queue of one, or a product that is not in it (an edited URL).
 */
export function queueStep(
  queue: readonly string[] | undefined,
  productId: string,
): QueueStep | null {
  if (queue === undefined || queue.length < 2) {
    return null;
  }
  const index = queue.indexOf(productId);
  if (index === -1) {
    return null;
  }
  return { position: index + 1, total: queue.length, nextProductId: queue[index + 1] ?? null };
}

/**
 * The stores the next product opens with: the ones she chose on the last product that can take
 * it, so she does not tick them again. Null when none can, and the screen picks as usual.
 */
export function carriedStores(
  chosenBefore: readonly string[] | undefined,
  openStoreIds: readonly string[],
): string[] | null {
  if (chosenBefore === undefined) {
    return null;
  }
  const open = new Set(openStoreIds);
  const carried = chosenBefore.filter((id) => open.has(id));
  return carried.length === 0 ? null : carried;
}
