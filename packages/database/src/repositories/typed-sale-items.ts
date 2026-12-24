export interface TypedItem {
  readonly id: string;
  readonly supplierProductId: string | null;
  readonly title: string;
  readonly quantity: number;
}

export interface SyncedItem {
  readonly externalListingId: string;
  readonly title: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  /** Null when the ad was not published here. */
  readonly listingTargetId: string | null;
  /** Null when the ad is not tied to a catalog product. */
  readonly supplierProductId: string | null;
}

export interface SaleItemsComparison {
  /** The typed products and quantities are the ones the store sold, as far as it can be told. */
  readonly same: boolean;
  /** Every ad of the sale is tied to a catalog product. */
  readonly allKnown: boolean;
  /** Each typed item with the ad that sold it. */
  readonly pairs: readonly { readonly typed: TypedItem; readonly synced: SyncedItem }[];
}

function sameLine(typed: TypedItem, synced: SyncedItem): boolean {
  return typed.quantity === synced.quantity && typed.supplierProductId === synced.supplierProductId;
}

/**
 * Compares a typed sale with the one its store brought. An ad with no catalog product says nothing
 * of which product it sells, so one left over is taken as the typed item left over of the same
 * quantity, as long as there is a single one of each.
 */
export function compareSaleItems(
  typedItems: readonly TypedItem[],
  syncedItems: readonly SyncedItem[],
): SaleItemsComparison {
  const pairs: { typed: TypedItem; synced: SyncedItem }[] = [];
  const typedLeft = [...typedItems];
  const syncedLeft: SyncedItem[] = [];
  for (const synced of syncedItems) {
    const index = typedLeft.findIndex((typed) => sameLine(typed, synced));
    const [typed] = index === -1 ? [] : typedLeft.splice(index, 1);
    if (typed === undefined) {
      syncedLeft.push(synced);
      continue;
    }
    pairs.push({ typed, synced });
  }
  const allKnown = syncedItems.every((item) => item.supplierProductId !== null);
  const [typed, ...otherTyped] = typedLeft;
  const [synced, ...otherSynced] = syncedLeft;
  if (typed === undefined || synced === undefined) {
    return { same: typedLeft.length === 0 && syncedLeft.length === 0, allKnown, pairs };
  }
  const oneLeft = otherTyped.length === 0 && otherSynced.length === 0;
  if (oneLeft && synced.supplierProductId === null && typed.quantity === synced.quantity) {
    return { same: true, allKnown, pairs: [...pairs, { typed, synced }] };
  }
  return { same: false, allKnown, pairs };
}
