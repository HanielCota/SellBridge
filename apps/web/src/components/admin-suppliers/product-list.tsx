import { Icon } from "@/components/icons/icon";
import { LayersIcon } from "@/components/icons/solar";
import type { AdminSupplierProduct } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import type { AdminSupplierSearch } from "@sellbridge/shared/schemas";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SearchInput } from "@/components/data/search-input";
import type { StatusTone } from "@/components/data/tone-status";
import { AdminPanel, AdminStatus, type AdminTone } from "@/components/admin-console";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import { AdminRowsSkeleton } from "@/components/admin-console/admin-rows-skeleton";
import {
  adminSetProductActive,
  type adminListProducts,
} from "@/features/admin-suppliers/suppliers.functions";
import { catalogStatusMessage, productSaleStatus } from "@/features/admin-suppliers/catalog-status";
import { shelfLabel, shelfParts } from "@/features/admin-suppliers/shelf-label";
import { adminProductsQueryOptions } from "@/features/admin-suppliers/suppliers.queries";
import { useCatalogAction } from "@/features/admin-suppliers/use-catalog-action";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { ProductForm } from "./product-form";
import { ProductBatchArea } from "./product-bulk-bar";
import { RemovedProducts } from "./removed-products";
import { ProductPicksValue, SelectPageCheckbox, SelectProductCheckbox } from "./product-picks";
import type { PickedProduct } from "@/features/admin-suppliers/product-selection";
import { useProductPicks } from "@/features/admin-suppliers/use-product-picks";
import { ACTION_ICONS, CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";

const CreateIcon = ACTION_ICONS.createProduct.icon;

function ProductActions({
  product,
  onEdit,
}: {
  product: AdminSupplierProduct;
  onEdit: (product: AdminSupplierProduct) => void;
}) {
  // Deactivating pauses the resellers' listings, one click away from "Editar": the notice undoes it.
  const setActive = useCatalogAction(
    adminSetProductActive,
    (result) => catalogStatusMessage("Produto", result),
    undefined,
    (input) => (input.data.active ? null : { data: { ...input.data, active: true } }),
  );
  return (
    <div className="flex flex-wrap gap-2">
      <Hint label={CONTROL_HINTS.editProduct} openOnTap={false}>
        <Button variant="outline" size="sm" onClick={() => onEdit(product)}>
          Editar
        </Button>
      </Hint>
      <Hint label={product.active ? CONTROL_HINTS.deactivateProduct : undefined} openOnTap={false}>
        <Button
          variant={product.active ? "destructive" : "secondary"}
          size="sm"
          disabled={setActive.isPending}
          onClick={() =>
            setActive.mutate({
              data: {
                supplierId: product.supplierId,
                productId: product.id,
                active: !product.active,
              },
            })
          }
        >
          {setActive.isPending ? "Salvando…" : product.active ? "Desativar" : "Ativar"}
        </Button>
      </Hint>
    </div>
  );
}

/** The shelf count in the row's color; what paid orders hold, quieter beside it. */
function ShelfCount({ stock, reservedStock }: { stock: number; reservedStock: number }) {
  const { shelf, held } = shelfParts(stock, reservedStock);
  return (
    <span className="tabular-nums">
      {shelf}
      {held === null ? null : <span className="text-muted-foreground"> · {held}</span>}
    </span>
  );
}

type ListedProduct = AdminSupplierProduct & { missingForSale: readonly string[] };

const ADMIN_TONES: Readonly<Record<StatusTone, AdminTone>> = {
  success: "success",
  warning: "warning",
  danger: "danger",
  info: "info",
  muted: "neutral",
  returned: "neutral",
};

/** The sale status, and under a draft what keeps it off sale. */
function SaleStatus({ product }: { product: ListedProduct }) {
  const status = productSaleStatus(product);
  return (
    <div className="grid justify-items-start gap-1">
      <AdminStatus tone={ADMIN_TONES[status.tone]} label={status.label} />
      {status.detail === null ? null : (
        <p className="max-w-56 text-footnote text-muted-foreground">{status.detail}</p>
      )}
    </div>
  );
}

const columnHelper = createServerColumnHelper<ListedProduct>();
function picked(product: ListedProduct): PickedProduct {
  return { id: product.id, title: product.title, reviewStatus: product.reviewStatus };
}

function productColumns(onEdit: (product: AdminSupplierProduct) => void) {
  return columnHelper.columns([
    columnHelper.display({
      id: "select",
      header: (information) => (
        <SelectPageCheckbox
          page={information.table.getRowModel().rows.map((row) => picked(row.original))}
        />
      ),
      cell: (information) => <SelectProductCheckbox product={picked(information.row.original)} />,
    }),
    columnHelper.accessor("sku", { header: "Código" }),
    columnHelper.accessor("title", { header: "Produto" }),
    columnHelper.accessor("costCents", {
      header: "Custo",
      cell: (information) => formatCents(information.getValue()),
    }),
    columnHelper.accessor("stock", {
      header: "Estoque",
      cell: (information) => (
        <ShelfCount
          stock={information.getValue()}
          reservedStock={information.row.original.reservedStock}
        />
      ),
    }),
    columnHelper.display({
      id: "status",
      header: "Situação",
      cell: (information) => <SaleStatus product={information.row.original} />,
    }),
    columnHelper.display({
      id: "actions",
      header: "Ações",
      cell: (information) => <ProductActions product={information.row.original} onEdit={onEdit} />,
    }),
  ]);
}

function MobileProductRow({
  row,
  onEdit,
}: {
  row: ListedProduct;
  onEdit: (product: AdminSupplierProduct) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <div className="flex items-start gap-3">
          <SelectProductCheckbox product={picked(row)} />
          <p className="font-medium">{row.title}</p>
        </div>
        <p className="text-sm text-muted-foreground">
          {row.sku} · {formatCents(row.costCents)} · Estoque:{" "}
          {shelfLabel(row.stock, row.reservedStock)}
        </p>
        <SaleStatus product={row} />
      </div>
      <ProductActions product={row} onEdit={onEdit} />
    </div>
  );
}

function ProductTable({
  query,
  onPageChange,
  onEdit,
}: {
  query: UseQueryResult<Awaited<ReturnType<typeof adminListProducts>>>;
  onPageChange: (page: number) => void;
  onEdit: (product: AdminSupplierProduct) => void;
}) {
  const columns = useMemo(() => productColumns(onEdit), [onEdit]);
  if (query.isPending) {
    return <AdminRowsSkeleton label="Carregando produtos" />;
  }
  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (query.data.items.length === 0) {
    return (
      <EmptyState
        bare
        icon={LayersIcon}
        title="Nenhum produto"
        description="Crie um produto, importe uma planilha ou mude a busca."
      />
    );
  }
  return (
    <DataTable
      columns={columns}
      data={query.data.items}
      caption="Produtos do fornecedor"
      getRowId={(row) => row.id}
      bare
      renderMobileRow={(row) => <MobileProductRow row={row} onEdit={onEdit} />}
      footer={
        <PaginationBar
          page={query.data.page}
          totalPages={query.data.totalPages}
          total={query.data.total}
          onPageChange={onPageChange}
        />
      }
    />
  );
}

interface ProductListProps {
  supplierId: string;
  categories: { id: string; name: string }[];
  search: AdminSupplierSearch;
  onSearch: (query: string | undefined) => void;
  onPageChange: (page: number) => void;
  /** A quieter action beside "Novo produto" (the spreadsheet import on the supplier record). */
  secondaryAction?: ReactNode;
}

export function ProductList({
  supplierId,
  categories,
  search,
  onSearch,
  onPageChange,
  secondaryAction,
}: ProductListProps) {
  const [selected, setSelected] = useState<AdminSupplierProduct | null | undefined>(undefined);
  const query = useQuery(adminProductsQueryOptions(supplierId, search));
  const { term, setTerm } = useUrlSearchQuery({ urlQuery: search.query, commitQuery: onSearch });
  const picks = useProductPicks();
  return (
    <ProductPicksValue value={picks.context}>
      {selected === undefined ? null : (
        <ProductForm
          key={selected?.id ?? "new"}
          supplierId={supplierId}
          product={selected ?? undefined}
          categories={categories}
          onClose={() => setSelected(undefined)}
        />
      )}
      <AdminPanel
        title="Produtos"
        description="Desativar tira o produto do catálogo e pausa os anúncios dos revendedores. Os pedidos existentes continuam."
        {...(query.data === undefined ? {} : { count: query.data.total })}
        actions={
          <>
            {secondaryAction}
            <Button size="sm" onClick={() => setSelected(null)}>
              <Icon icon={CreateIcon} aria-hidden="true" />
              Novo produto
            </Button>
          </>
        }
        flush
      >
        <div className="border-b border-border px-5 py-3">
          <SearchInput
            label="Buscar produtos"
            placeholder="Buscar por código ou título"
            className="w-full"
            value={term}
            onValueChange={setTerm}
            maxLength={100}
          />
        </div>
        <ProductBatchArea supplierId={supplierId} picks={picks} />
        <div aria-busy={query.isFetching}>
          <ProductTable query={query} onPageChange={onPageChange} onEdit={setSelected} />
        </div>
      </AdminPanel>
      <RemovedProducts supplierId={supplierId} />
    </ProductPicksValue>
  );
}
