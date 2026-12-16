/** The reseller as registered, with the marketplace shop in parentheses when the names differ. */
export function resellerLabel(resellerName: string, shopName: string): string {
  if (resellerName.trim() === "" || resellerName === shopName) {
    return shopName;
  }
  return `${resellerName} (loja ${shopName})`;
}
