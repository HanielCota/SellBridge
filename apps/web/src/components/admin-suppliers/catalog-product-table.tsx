import { LayersIcon } from "@/components/icons/solar";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AdminStatus, type AdminTone } from "@/components/admin-console";
import { ProductVisual } from "@/components/catalog/product-visual";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import { PaginationBar } from "@/components/data/pagination-bar";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { productStatus } from "@/components/seller-products/editor-controls";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { adminListCatalogProductsFn } from "@/features/seller-products/products.functions";
import { errorMessage } from "@/lib/errors";

type CatalogPage = Awaited<ReturnType<typeof adminListCatalogProductsFn>>;
type CatalogRow = CatalogPage["items"][number];
type OpenProduct = (tenantId: string, productId: string) => void;

const ORIGIN_LABELS: Readonly<Record<CatalogRow["origin"], string>> = {
  seller: "Produto próprio do revendedor",
  supplier: "Catálogo de fornecedores",
};

const STATUS_TONES: Readonly<Record<string, AdminTone>> = {
  Bloqueado: "danger",
  Reprovado: "danger",
  Arquivado: "neutral",
  "Em análise": "info",
  "Pronto para publicar": "success",
  Aprovado: "success",
  Rascunho: "warning",
};

function ProductStatusPill({ row }: { row: CatalogRow }) {
  const label = productStatus(row.product, row.origin);
  return <AdminStatus tone={STATUS_TONES[label] ?? "neutral"} label={label} />;
}

function ProductCell({ row }: { row: CatalogRow }) {
  return (
    <div className="flex max-w-[22rem] min-w-0 items-center gap-3 whitespace-normal">
      <ProductVisual
        imageUrl={row.product.imageUrls[0] ?? null}
        title={row.product.title}
        categoryName={null}
        compact
        className="size-11 shrink-0 rounded-xl"
      />
      <span className="min-w-0">
        <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">
          {row.product.title || "Rascunho sem título"}
        </span>
        <span className="block text-footnote text-muted-foreground">Código {row.product.sku}</span>
      </span>
    </div>
  );
}

function OwnerCell({ row }: { row: CatalogRow }) {
  return (
    <span className="block max-w-[16rem] whitespace-normal [overflow-wrap:anywhere]">
      <span className="line-clamp-2">{row.ownerName ?? row.sourceName}</span>
      <span className="block text-footnote text-muted-foreground">{ORIGIN_LABELS[row.origin]}</span>
    </span>
  );
}

/** A reseller's product opens in the editor here; a supplier's in the supplier's record. */
function ManageAction({ row, onOpen }: { row: CatalogRow; onOpen: OpenProduct }) {
  const tenantId = row.tenantId;
  if (tenantId === null) {
    // The same link on every product of a supplier: a quiet text link, not a button per row.
    return (
      <Link
        to="/admin/fornecedores/$supplierId"
        params={{ supplierId: row.sourceId }}
        search={{ secao: "produtos" }}
        aria-label={`Abrir catálogo de ${row.sourceName}`}
        className="inline-flex min-h-6 items-center rounded-sm text-sm font-medium text-muted-foreground underline decoration-foreground/30 underline-offset-4 outline-none hover:text-foreground hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Abrir catálogo
      </Link>
    );
  }
  return (
    <Button variant="outline" size="sm" onClick={() => onOpen(tenantId, row.product.id)}>
      Gerenciar produto do cliente
    </Button>
  );
}

const columnHelper = createServerColumnHelper<CatalogRow>();
function catalogColumns(onOpen: OpenProduct) {
  return columnHelper.columns([
    columnHelper.display({
      id: "product",
      header: "Produto",
      cell: (information) => <ProductCell row={information.row.original} />,
    }),
    columnHelper.display({
      id: "owner",
      header: "Dono",
      cell: (information) => <OwnerCell row={information.row.original} />,
    }),
    columnHelper.display({
      id: "status",
      header: "Situação",
      cell: (information) => <ProductStatusPill row={information.row.original} />,
    }),
    columnHelper.display({
      id: "action",
      header: () => <span className="sr-only">Ação</span>,
      cell: (information) => <ManageAction row={information.row.original} onOpen={onOpen} />,
    }),
  ]);
}

function MobileCatalogRow({ row, onOpen }: { row: CatalogRow; onOpen: OpenProduct }) {
  return (
    <div className="space-y-3">
      <ProductCell row={row} />
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span className="min-w-0">{row.ownerName ?? row.sourceName}</span>
        <ProductStatusPill row={row} />
      </div>
      <ManageAction row={row} onOpen={onOpen} />
    </div>
  );
}

interface CatalogProductTableProps {
  query: UseQueryResult<CatalogPage>;
  onOpen: OpenProduct;
  onPageChange: (page: number) => void;
}

/** Every product of the platform (resellers' own and suppliers'), in one flush table. */
export function CatalogProductTable({ query, onOpen, onPageChange }: CatalogProductTableProps) {
  if (query.isPending) {
    return (
      <div className="p-5">
        <Skeleton className="h-64 rounded-xl" aria-label="Carregando produtos" />
      </div>
    );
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
        title="Nenhum produto com estes filtros"
        description="Mude a busca ou escolha outra origem."
      />
    );
  }
  return (
    <DataTable
      columns={catalogColumns(onOpen)}
      data={query.data.items}
      caption="Produtos da plataforma"
      getRowId={(row) => row.product.id}
      bare
      renderMobileRow={(row) => <MobileCatalogRow row={row} onOpen={onOpen} />}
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
