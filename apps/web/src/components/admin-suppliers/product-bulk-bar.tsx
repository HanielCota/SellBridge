import { Button } from "@/components/ui/button";
import {
  pickedDrafts,
  publishOutcomeMessage,
  type BatchResult,
  type ProductPicks,
} from "@/features/admin-suppliers/product-selection";
import { adminPublishSupplierDrafts } from "@/features/admin-suppliers/suppliers.functions";
import { useCatalogAction } from "@/features/admin-suppliers/use-catalog-action";
import type { useProductPicks } from "@/features/admin-suppliers/use-product-picks";
import { RefusedProducts } from "./product-picks";

function selectedLabel(count: number): string {
  return count === 1 ? "1 produto selecionado" : `${count} produtos selecionados`;
}

/**
 * Appears once something is picked, above the table: what the team can do with the picks.
 * "Publicar rascunhos" counts only drafts, the products it can act on.
 */
function ProductBulkBar({
  supplierId,
  picks,
  onClear,
  onPublished,
}: {
  supplierId: string;
  picks: ProductPicks;
  onClear: () => void;
  onPublished: (result: BatchResult) => void;
}) {
  const publish = useCatalogAction(
    adminPublishSupplierDrafts,
    (result) => publishOutcomeMessage(result.done.length, result.refused.length),
    onPublished,
  );
  if (picks.size === 0) {
    return null;
  }
  const drafts = pickedDrafts(picks);
  return (
    <div
      className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-5 py-2"
      role="toolbar"
      aria-label="Ações para os produtos selecionados"
    >
      <p className="mr-auto text-sm font-medium tabular-nums">{selectedLabel(picks.size)}</p>
      <Button
        variant="outline"
        size="sm"
        disabled={drafts.length === 0 || publish.isPending}
        title={drafts.length === 0 ? "Nenhum rascunho na seleção" : undefined}
        onClick={() =>
          publish.mutate({
            data: { supplierId, productIds: drafts.map((product) => product.id) },
          })
        }
      >
        {publish.isPending ? "Publicando…" : `Publicar rascunhos (${drafts.length})`}
      </Button>
      <Button variant="ghost" size="sm" onClick={onClear}>
        Limpar seleção
      </Button>
    </div>
  );
}

/** The bar for the picks and, under it, what the last bulk action left as it was. */
export function ProductBatchArea({
  supplierId,
  picks,
}: {
  supplierId: string;
  picks: ReturnType<typeof useProductPicks>;
}) {
  return (
    <>
      <ProductBulkBar
        supplierId={supplierId}
        picks={picks.context.picks}
        onClear={picks.clearPicks}
        onPublished={picks.afterBatch}
      />
      <RefusedProducts
        title="Ficaram como estavam"
        refused={picks.refused}
        onDismiss={picks.dismissRefused}
      />
    </>
  );
}
