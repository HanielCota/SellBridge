/**
 * The buyer as the marketplace named them. Without a marketplace (resellers' own screens) a missing
 * name is "not informed"; the supplier panel passes it, since Shopee masks the name of CPF shops and
 * the name is then only on the label.
 */
export function displayBuyerName(name: string | null, marketplace?: string): string {
  if (name !== null) {
    return name;
  }
  if (marketplace === undefined) {
    return "Comprador não informado";
  }
  return marketplace === "shopee" ? "Nome na etiqueta (a Shopee esconde)" : "Nome só na etiqueta";
}
