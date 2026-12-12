import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { supplierPanelCatalogKey } from "../catalog.queries";
import { supplierPanelGetModelForm } from "./grid.functions";

/** Loaded once per opened form: autosave answers carry the newer versions afterwards. */
export const supplierPanelModelFormQueryOptions = (supplierId: string, modelId?: string) =>
  queryOptions({
    queryKey: [...supplierPanelCatalogKey(supplierId), "model-form", modelId ?? "new"],
    queryFn: () => supplierPanelGetModelForm({ data: { supplierId, modelId } }),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: modelId === undefined ? 5 * 60_000 : 0,
  });

/** Autosave may have populated this entry before the saved address began observing it. */
export function dropClosedModelForm(
  client: QueryClient,
  supplierId: string,
  modelId: string,
): void {
  client.removeQueries({
    queryKey: supplierPanelModelFormQueryOptions(supplierId, modelId).queryKey,
    exact: true,
    predicate: (query) => query.getObserversCount() === 0,
  });
}
