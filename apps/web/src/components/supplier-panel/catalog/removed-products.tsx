import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SmartDate } from "@/components/data/smart-date";
import { Button } from "@/components/ui/button";
import {
  supplierPanelListRemoved,
  supplierPanelRestoreProduct,
} from "@/features/supplier-panel/removal/removal.functions";
import { errorMessage } from "@/lib/errors";

const PAGE_SIZE = 10;
export const REMOVED_PRODUCTS_TITLE_ID = "removed-products-title";

type RemovedGroup = Awaited<ReturnType<typeof supplierPanelListRemoved>>["items"][number];

function RestoreButton({ supplierId, group }: { supplierId: string; group: RemovedGroup }) {
  const queryClient = useQueryClient();
  const target =
    group.modelId === null
      ? { supplierId, productId: group.productId }
      : { supplierId, modelId: group.modelId };
  const restore = useMutation({
    mutationFn: async () => await supplierPanelRestoreProduct({ data: target }),
    onSuccess: async () => {
      toast.success("Produto de volta à lista, desativado: ative quando puder vender de novo.");
      await queryClient.invalidateQueries({ queryKey: ["supplier-panel", supplierId] });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  // A double click lands before the button disables: the second restore would only report an error.
  const sending = useRef(false);
  const send = () => {
    if (sending.current) {
      return;
    }
    sending.current = true;
    restore.mutate(undefined, {
      onSettled: () => {
        sending.current = false;
      },
    });
  };
  return (
    <Button variant="outline" size="sm" disabled={restore.isPending} onClick={send}>
      {restore.isPending ? "Restaurando…" : "Restaurar"}
    </Button>
  );
}

function groupDetail(group: RemovedGroup): string {
  if (group.modelId === null) {
    return group.sku;
  }
  return `${group.combinations} ${group.combinations === 1 ? "combinação" : "combinações"} de cor e tamanho`;
}

/**
 * "Excluídos": products the supplier deleted that a reseller had listed or sold, kept for their
 * orders. Restoring brings one back to the list, off sale. Hidden while there are none.
 */
export function RemovedProducts({ supplierId }: { supplierId: string }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["supplier-panel", supplierId, "removed-products", page],
    queryFn: async () =>
      await supplierPanelListRemoved({ data: { supplierId, page, pageSize: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  });
  if (query.data === undefined || query.data.total === 0) {
    return null;
  }
  return (
    <section aria-labelledby={REMOVED_PRODUCTS_TITLE_ID} className="space-y-3">
      <div className="space-y-1">
        <h2 id={REMOVED_PRODUCTS_TITLE_ID} tabIndex={-1} className="section-title outline-none">
          Excluídos · {query.data.total}
        </h2>
        <p className="text-sm text-muted-foreground">
          Produtos que já tinham anúncios ou vendas ficam guardados aqui para os pedidos. Restaurar
          devolve o produto à lista, ainda desativado.
        </p>
      </div>
      <ul
        className="surface-card divide-y divide-border overflow-hidden rounded-3xl bg-card"
        aria-busy={query.isFetching}
      >
        {query.data.items.map((group) => (
          <li key={group.key} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <div className="mr-auto min-w-0">
              <p className="font-medium">{group.title}</p>
              <p className="text-sm text-muted-foreground">
                {groupDetail(group)}
                {group.removedAt === null ? null : (
                  <>
                    {" · Excluído "}
                    <SmartDate date={group.removedAt} />
                  </>
                )}
              </p>
            </div>
            <RestoreButton supplierId={supplierId} group={group} />
          </li>
        ))}
      </ul>
      {query.data.totalPages > 1 ? (
        <PaginationBar
          page={query.data.page}
          totalPages={query.data.totalPages}
          total={query.data.total}
          onPageChange={setPage}
        />
      ) : null}
    </section>
  );
}
