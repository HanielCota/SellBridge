import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { cardView } from "@/features/catalog/model-card";
import { productSearchQuery } from "@/features/catalog/product-search-query";

/** What the product window on the supplier's page offers at the bottom. */
export type SupplierProductAction =
  | "sold-out"
  /** One of her stores sells this supplier: the product can be published. */
  | "publish"
  /** She has stores, none with this supplier: she picks which one starts selling it. */
  | "choose-store"
  /** No store yet: Lojas opens with this supplier chosen. */
  | "connect-store";

export function supplierProductAction(
  product: SellableCatalogProduct,
  account: { canPublish: boolean; storeCount: number },
): SupplierProductAction {
  if (cardView(product).stock <= 0) {
    return "sold-out";
  }
  if (account.canPublish) {
    return "publish";
  }
  return account.storeCount > 0 ? "choose-store" : "connect-store";
}

/** The Catálogo showing one product of a supplier, for the store that now sells it. */
export function soldProductSearch(product: SellableCatalogProduct, storeId: string) {
  return { store: storeId, supplier: product.supplierId, query: productSearchQuery(product) };
}
