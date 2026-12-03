/**
 * The products in the order of their ids (latest sale first), leaving out the ids with no product:
 * one no longer for sale is simply not offered again.
 */
export function inSaleOrder<Product extends { readonly id: string }>(
  productIds: readonly string[],
  products: readonly Product[],
): Product[] {
  const productsById = new Map(products.map((product) => [product.id, product]));
  return productIds.flatMap((productId) => {
    const product = productsById.get(productId);
    return product === undefined ? [] : [product];
  });
}
