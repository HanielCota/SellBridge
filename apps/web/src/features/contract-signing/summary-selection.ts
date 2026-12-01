/** True when the contract has points and every one of them is ticked. */
export function areAllSummaryItemsConfirmed(
  itemIds: readonly string[],
  confirmed: ReadonlySet<string>,
): boolean {
  return itemIds.length > 0 && itemIds.every((itemId) => confirmed.has(itemId));
}

/** The ticked set after the "all points" box changes: every point, or none. */
export function confirmAllSummaryItems(
  itemIds: readonly string[],
  checked: boolean,
): ReadonlySet<string> {
  return new Set(checked ? itemIds : []);
}
