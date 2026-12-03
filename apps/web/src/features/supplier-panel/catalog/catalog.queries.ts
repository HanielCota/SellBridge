import type { CatalogListSearch } from "@sellbridge/shared/supplier-panel-catalog-schemas";
import { keepPreviousData, type QueryClient, queryOptions } from "@tanstack/react-query";
import { supplierPanelGetProductForm, supplierPanelListProducts } from "./catalog.functions";

export const supplierPanelCatalogKey = (supplierId: string) =>
  ["supplier-panel", supplierId, "catalog"] as const;

export const supplierPanelProductsQueryOptions = (supplierId: string, search: CatalogListSearch) =>
  queryOptions({
    queryKey: [...supplierPanelCatalogKey(supplierId), "list", search],
    queryFn: () => supplierPanelListProducts({ data: { supplierId, ...search } }),
    placeholderData: keepPreviousData,
  });

// A sale, a Bling sync or another tab can change a saved product while its form is closed, and
// autosave sends the opened stock and version as its conflict guard. So a saved product's copy
// is dropped when its form closes and the next opening reads it again. The empty form for a new
// product has nothing to go stale and keeps the prefetched copy.
const SAVED_FORM_KEPT_AFTER_CLOSE_IN_MS = 0;
const NEW_FORM_KEPT_AFTER_CLOSE_IN_MS = 5 * 60_000;

/** Loaded once per opened form: autosave answers carry the newer versions afterwards. */
export const supplierPanelProductFormQueryOptions = (supplierId: string, productId?: string) =>
  queryOptions({
    queryKey: [...supplierPanelCatalogKey(supplierId), "form", productId ?? "new"],
    queryFn: () => supplierPanelGetProductForm({ data: { supplierId, productId } }),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime:
      productId === undefined ? NEW_FORM_KEPT_AFTER_CLOSE_IN_MS : SAVED_FORM_KEPT_AFTER_CLOSE_IN_MS,
  });

/**
 * Drops a saved product's form copy once no form shows it. `gcTime` alone misses the copy
 * autosave writes when a new product is first saved: that write creates the entry with the
 * cache's default time, and TanStack Query never shortens a query's `gcTime` afterwards.
 */
export function dropClosedProductForm(
  queryClient: QueryClient,
  supplierId: string,
  productId: string,
): void {
  queryClient.removeQueries({
    queryKey: supplierPanelProductFormQueryOptions(supplierId, productId).queryKey,
    exact: true,
    predicate: (query) => query.getObserversCount() === 0,
  });
}
