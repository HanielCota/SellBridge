import type {
  SupplierPanelListProduct,
  SupplierRemovalImpact as RemovalImpact,
} from "@sellbridge/database/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  supplierPanelRemovalImpact,
  supplierPanelRemoveProduct,
  supplierPanelRestoreProduct,
} from "@/features/supplier-panel/removal/removal.functions";
import {
  removalConsequence,
  removalDoneMessage,
} from "@/features/supplier-panel/removal/removal-wording";
import { errorMessage } from "@/lib/errors";
import { REMOVED_PRODUCTS_TITLE_ID } from "./removed-products";

/** Long enough to read the notice and reach "Desfazer" (WCAG 2.2.1). */
const UNDO_NOTICE_IN_MS = 10_000;

function removalTarget(product: SupplierPanelListProduct) {
  if (product.grid === null) {
    return { supplierId: product.supplierId, productId: product.id };
  }
  return { supplierId: product.supplierId, modelId: product.grid.modelId };
}

function productName(product: SupplierPanelListProduct): string {
  if (product.grid === null) {
    return product.title || product.sku;
  }
  return product.grid.title;
}

function impactText(
  impact: { isError: boolean; error: unknown; data: RemovalImpact | undefined },
  product: SupplierPanelListProduct,
): string {
  if (impact.isError) {
    return errorMessage(impact.error);
  }
  if (impact.data === undefined) {
    return "Conferindo os anúncios e os pedidos deste produto…";
  }
  return removalConsequence(impact.data, productName(product));
}

function useRemoval(product: SupplierPanelListProduct, onDone: () => void) {
  const queryClient = useQueryClient();
  const target = removalTarget(product);
  const refresh = async () =>
    await queryClient.invalidateQueries({ queryKey: ["supplier-panel", product.supplierId] });
  // A plain call, not a mutation hook: the row (and its hooks) is gone once the list refreshes.
  const restore = async () => {
    try {
      await supplierPanelRestoreProduct({ data: target });
      toast.success("Produto de volta à lista, desativado: ative quando puder vender de novo.");
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error), { id: "action-error" });
    }
  };
  const remove = useMutation({
    mutationFn: async () => await supplierPanelRemoveProduct({ data: target }),
    onSuccess: async (result) => {
      onDone();
      if (result.kept) {
        toast.success(removalDoneMessage(result), {
          duration: UNDO_NOTICE_IN_MS,
          action: { label: "Desfazer", onClick: () => void restore() },
        });
        await refresh();
        // The row is gone with its button: keep the keyboard where the product went.
        requestAnimationFrame(() => document.getElementById(REMOVED_PRODUCTS_TITLE_ID)?.focus());
        return;
      }
      toast.success(removalDoneMessage(result));
      await refresh();
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  // A double click lands before the button disables: the second delete would only report an error.
  const sending = useRef(false);
  const confirm = () => {
    if (sending.current) {
      return;
    }
    sending.current = true;
    remove.mutate(undefined, {
      onSettled: () => {
        sending.current = false;
      },
    });
  };
  return { remove, confirm };
}

/**
 * Deletes a product from the supplier's list. One nobody listed or sold goes for good; any other
 * is kept for its orders, its live listings pause, and it can come back from "Excluídos".
 */
export function ProductDeleteButton({ product }: { product: SupplierPanelListProduct }) {
  const [confirming, setConfirming] = useState(false);
  const { remove, confirm } = useRemoval(product, () => setConfirming(false));
  const impact = useQuery({
    queryKey: ["supplier-panel", product.supplierId, "removal-impact", product.id],
    queryFn: async () => await supplierPanelRemovalImpact({ data: removalTarget(product) }),
    enabled: confirming,
    staleTime: 0,
  });
  const description = impactText(impact, product);
  const confirmDisabled =
    remove.isPending || impact.isFetching || impact.isError || impact.data === undefined;
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
        Excluir
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Excluir este produto?"
        description={description}
        confirmLabel="Excluir"
        pendingLabel={remove.isPending ? "Excluindo…" : "Excluir"}
        isPending={confirmDisabled}
        destructive
        onConfirm={confirm}
      />
    </>
  );
}
