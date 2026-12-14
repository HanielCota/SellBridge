/** The buyer as the marketplace named them; Shopee masks the name of CPF shops, so it is on the label only. */
export function displayBuyerName(name: string | null, marketplace?: string): string {
  if (name !== null) {
    return name;
  }
  return marketplace === "shopee" ? "Nome na etiqueta (a Shopee esconde)" : "Nome só na etiqueta";
}
