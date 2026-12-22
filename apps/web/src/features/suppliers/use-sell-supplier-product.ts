import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useInvalidateStores } from "@/components/stores/store-supplier-dialog";
import { addStoreSupplierFn } from "@/features/stores/store-suppliers.functions";
import { soldProductSearch } from "./sell-product";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The Catálogo was opened right after its supplier entered the store: it confirms that. */
    supplierAdded?: boolean;
  }
}

/** Adds the product's supplier to a store, then opens the Catálogo of that store on the product. */
export function useSellSupplierProduct() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const invalidateStores = useInvalidateStores();
  return useMutation({
    // Paused until the internet returns, it would hold the window shut without saying why.
    networkMode: "always",
    mutationFn: ({ product, storeId }: { product: SellableCatalogProduct; storeId: string }) =>
      addStoreSupplierFn({
        data: { storeConnectionId: storeId, supplierId: product.supplierId },
      }),
    onSuccess: async (_result, { product, storeId }) => {
      // Lists read before the supplier entered the store would show it empty.
      queryClient.removeQueries({ queryKey: ["sellable-catalog"] });
      await navigate({
        to: "/catalogo",
        search: soldProductSearch(product, storeId),
        state: { supplierAdded: true },
      });
      // Only after leaving: refreshed earlier, this page would swap its button mid-way.
      queryClient.removeQueries({ queryKey: ["supplier-catalog"] });
      await invalidateStores();
    },
  });
}
