import { useState } from "react";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  pickedDrafts,
  publishOutcomeMessage,
  removalConsequence,
  removalOutcomeMessage,
  type BatchResult,
  type ProductPicks,
} from "@/features/admin-suppliers/product-selection";
import {
  adminPublishSupplierDrafts,
  adminRemoveSupplierProducts,
} from "@/features/admin-suppliers/suppliers.functions";
import { useCatalogAction } from "@/features/admin-suppliers/use-catalog-action";
import type { useProductPicks } from "@/features/admin-suppliers/use-product-picks";
import { RefusedProducts } from "./product-picks";

function selectedLabel(count: number): string {
  return count === 1 ? "1 produto selecionado" : `${count} produtos selecionados`;
}

function productsLabel(count: number): string {
  return count === 1 ? "1 produto" : `${count} produtos`;
}

/** "Excluir": the consequence is written in the dialog before anything is deleted. */
function RemoveButton({
  supplierId,
  picks,
  onRemoved,
}: {
  supplierId: string;
  picks: ProductPicks;
  onRemoved: (result: BatchResult) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const remove = useCatalogAction(
    adminRemoveSupplierProducts,
    (result) => ({
      text: removalOutcomeMessage({
        deleted: result.deleted.length,
        hidden: result.hidden.length,
        pausedTargets: result.pausedTargets,
        refused: result.refused.length,
      }),
      partial: result.refused.length > 0,
    }),
    (result) => {
      setConfirming(false);
      onRemoved(result);
    },
  );
  return (
    <>
      <Button
        variant="destructive"
        size="sm"
        disabled={remove.isPending}
        onClick={() => setConfirming(true)}
      >
        {`Excluir (${picks.size})`}
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Excluir ${productsLabel(picks.size)}?`}
        description={removalConsequence(picks.size)}
        confirmLabel={`Excluir ${productsLabel(picks.size)}`}
        pendingLabel="Excluindo…"
        isPending={remove.isPending}
        destructive
        onConfirm={() => remove.mutate({ data: { supplierId, productIds: [...picks.keys()] } })}
      />
    </>
  );
}

/**
 * Appears once something is picked, above the table: what the team can do with the picks.
 * "Publicar rascunhos" counts only drafts, the products it can act on.
 */
function ProductBulkBar({
  supplierId,
  picks,
  onClear,
  onDone,
}: {
  supplierId: string;
  picks: ProductPicks;
  onClear: () => void;
  /** After any bulk action: only what stayed as it was keeps its pick. */
  onDone: (result: BatchResult) => void;
}) {
  const publish = useCatalogAction(
    adminPublishSupplierDrafts,
    (result) => ({
      text: publishOutcomeMessage(result.done.length, result.refused.length),
      partial: result.refused.length > 0,
    }),
    onDone,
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
      <RemoveButton supplierId={supplierId} picks={picks} onRemoved={onDone} />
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
        onDone={picks.afterBatch}
      />
      <RefusedProducts
        title="Ficaram como estavam"
        refused={picks.refused}
        onDismiss={picks.dismissRefused}
      />
    </>
  );
}
