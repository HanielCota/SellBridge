import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AdminPanel } from "@/components/admin-console";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SmartDate } from "@/components/data/smart-date";
import { Button } from "@/components/ui/button";
import { adminRestoreSupplierProduct } from "@/features/admin-suppliers/suppliers.functions";
import { adminRemovedProductsQueryOptions } from "@/features/admin-suppliers/suppliers.queries";
import { useCatalogAction } from "@/features/admin-suppliers/use-catalog-action";

function RestoreButton({ supplierId, productId }: { supplierId: string; productId: string }) {
  const restore = useCatalogAction(
    adminRestoreSupplierProduct,
    "Produto restaurado. Ele voltou à lista desativado: ative quando puder vender de novo.",
  );
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={restore.isPending}
      onClick={() => restore.mutate({ data: { supplierId, productId } })}
    >
      {restore.isPending ? "Restaurando…" : "Restaurar"}
    </Button>
  );
}

/**
 * "Excluídos": products the team deleted that a reseller had listed or sold, kept for their
 * orders and listings. Hidden while there are none.
 */
export function RemovedProducts({ supplierId }: { supplierId: string }) {
  const [page, setPage] = useState(1);
  const query = useQuery(adminRemovedProductsQueryOptions(supplierId, page));
  if (query.data === undefined || query.data.total === 0) {
    return null;
  }
  return (
    <AdminPanel
      title="Excluídos"
      description="Produtos excluídos que já tinham anúncios ou vendas: guardados para os pedidos. Restaurar devolve o produto à lista, ainda desativado."
      count={query.data.total}
      flush
    >
      <ul className="divide-y divide-border" aria-busy={query.isFetching}>
        {query.data.items.map((product) => (
          <li key={product.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <div className="mr-auto min-w-0">
              <p className="font-medium">{product.title}</p>
              <p className="text-sm text-muted-foreground">
                {product.sku}
                {product.removedAt === null ? null : (
                  <>
                    {" · Excluído "}
                    <SmartDate date={product.removedAt} />
                  </>
                )}
              </p>
            </div>
            <RestoreButton supplierId={supplierId} productId={product.id} />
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
    </AdminPanel>
  );
}
