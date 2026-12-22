import {
  getDirectorySupplier,
  listSellableCatalog,
  listStoreConnections,
  listSupplierCategories,
} from "@sellbridge/database/repositories";
import { MARKETPLACE_LABELS } from "@sellbridge/marketplaces";
import type { CatalogSearch } from "@sellbridge/shared/schemas";
import { database } from "@/lib/server/database";
import { withCatalogResellerPrices } from "@/features/catalog/catalog-prices.server";
import { productGridEnabled } from "@/lib/server/product-grid-switch";
import { canPublishSupplier } from "./supplier-publish-access";

/**
 * One supplier's page for a reseller: its products as the Catálogo shows them (a grid, or loose
 * colours of one model, as one card), its categories, and the stores she can publish to.
 */
export async function loadSupplierCatalog(
  tenantId: string,
  input: CatalogSearch & { supplierId: string },
) {
  const supplier = await getDirectorySupplier(database, input.supplierId);
  const [products, categories, stores] = await Promise.all([
    listSellableCatalog(
      database,
      tenantId,
      {
        includeModels: productGridEnabled(),
        supplierId: supplier.id,
        search: input.query,
        categorySlug: input.category,
        minCostCents: input.minCost,
        maxCostCents: input.maxCost,
        inStockOnly: input.inStock,
        sort: input.sort,
      },
      { page: input.page, pageSize: input.pageSize },
    ),
    listSupplierCategories(database, supplier.id),
    listStoreConnections(database, tenantId),
  ]);
  return {
    supplier,
    products: { ...products, items: await withCatalogResellerPrices(products.items) },
    categories,
    // The directory stays open (coordinator decision, function 1); publishing needs a store of it.
    canPublish: canPublishSupplier(stores, supplier.id),
    // Every store that still counts can start selling the supplier, as Lojas offers.
    accountStores: stores.map((store) => ({
      id: store.id,
      shopName: store.shopName,
      marketplace: store.marketplace,
      marketplaceLabel: MARKETPLACE_LABELS[store.marketplace],
    })),
    // Publishing goes only to connected stores, as in the Catálogo.
    stores: stores
      .filter((store) => store.status === "connected")
      .map((store) => ({
        id: store.id,
        shopName: store.shopName,
        marketplace: store.marketplace,
        supplierIds: store.supplierIds,
      })),
  };
}
