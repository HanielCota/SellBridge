import { LayersIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { MissingFiscalNotice } from "./missing-fiscal-notice";
import type {
  CatalogListSearch,
  CatalogStatusFilter,
} from "@sellbridge/shared/supplier-panel-catalog-schemas";
import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  FilterPanel,
  ListToolbar,
  SortMenu,
  type FilterGroupSpec,
} from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { supplierPanelListProducts } from "@/features/supplier-panel/catalog/catalog.functions";
import { supplierPanelProductsQueryOptions } from "@/features/supplier-panel/catalog/catalog.queries";
import { usePanelSupplierCanAddProducts } from "@/features/supplier-panel/use-panel-supplier";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { CatalogProductTable, type OpenGrid, type OpenProduct } from "./catalog-product-table";
import { PanelNotice } from "../panel-notice";
import { ProductSpreadsheetMenu } from "./product-spreadsheet-menu";
import { RemovedProducts } from "./removed-products";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";

/** Work first: what needs the supplier comes before what is already live. */
const STATUS_TABS: readonly { value: CatalogStatusFilter; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "rejected", label: "Reprovados" },
  { value: "draft", label: "Rascunhos" },
  { value: "approved", label: "Aprovados" },
];

const SORT_OPTIONS: readonly (Pick<CatalogListSearch, "sort" | "direction"> & { label: string })[] =
  [
    { sort: "updatedAt", direction: "desc", label: "Atualizados recentemente" },
    { sort: "title", direction: "asc", label: "Título de A a Z" },
    { sort: "stock", direction: "asc", label: "Menor estoque" },
    { sort: "stock", direction: "desc", label: "Maior estoque" },
    { sort: "costCents", direction: "desc", label: "Maior custo" },
    { sort: "sku", direction: "asc", label: "Código de A a Z" },
  ];

function sortKey(option: Pick<CatalogListSearch, "sort" | "direction">): string {
  return `${option.sort}:${option.direction}`;
}

type CatalogListQuery = UseQueryResult<Awaited<ReturnType<typeof supplierPanelListProducts>>>;

/** The products page; the old rows stay, dimmed, while a new filter, search, sort or page loads. */
function useCatalogProducts(supplierId: string, search: CatalogListSearch) {
  return useQuery({
    ...supplierPanelProductsQueryOptions(supplierId, search),
    placeholderData: keepPreviousData,
  });
}

const SKELETON_ROWS = ["a", "b", "c", "d", "e"];

/** The product table in its own shape while it loads: photo and name, code, situation, figures. */
function ProductsSkeleton() {
  return (
    <output
      aria-label="Carregando produtos"
      className="surface-card block divide-y overflow-hidden rounded-3xl bg-card"
    >
      <div className="flex gap-6 px-6 py-4">
        <Skeleton className="h-3.5 w-16" />
        <Skeleton className="ml-auto h-3.5 w-40" />
      </div>
      {SKELETON_ROWS.map((key) => (
        <div key={key} className="flex items-center gap-5 px-6 py-5">
          <Skeleton className="size-9 shrink-0 rounded-xl" />
          <div className="w-56 space-y-2">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-3.5 w-28" />
          </div>
          <Skeleton className="hidden h-4 w-14 md:block" />
          <div className="hidden w-60 space-y-1.5 md:block">
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="h-5 w-56 rounded-full" />
          </div>
          <Skeleton className="ml-auto hidden h-4 w-40 lg:block" />
          <Skeleton className="h-9 w-40 rounded-xl" />
        </div>
      ))}
    </output>
  );
}

function CatalogListBody({
  query,
  search,
  onSearchChange,
  onOpenProduct,
  onOpenGrid,
  onCreateProduct,
}: Omit<CatalogProductListProps, "supplierId" | "onOpenGrouping"> & { query: CatalogListQuery }) {
  const canAddProducts = usePanelSupplierCanAddProducts();
  if (query.isPending) {
    return <ProductsSkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data.items.length === 0) {
    const filtered = search.query !== undefined || search.status !== "all";
    return (
      <div className="motion-rise">
        <EmptyState
          icon={LayersIcon}
          title={filtered ? "Nenhum produto com essa busca" : "Nenhum produto ainda"}
          description={
            filtered ? "Mude a busca ou o status." : "Os produtos que você cadastrar aparecem aqui."
          }
          action={
            filtered ? (
              <Button
                variant="outline"
                onClick={() => onSearchChange({ query: undefined, status: "all", page: 1 })}
              >
                Limpar filtros
              </Button>
            ) : canAddProducts ? (
              <Button onClick={onCreateProduct}>Cadastrar produto</Button>
            ) : undefined
          }
        />
      </div>
    );
  }
  return (
    // A new set of rows (filter, search, sort, page) enters again; the old one dims meanwhile.
    <div
      key={query.data.items.map((item) => item.id).join()}
      className={cn(
        "motion-rise motion-table-rows transition-opacity motion-reduce:transition-none",
        query.isPlaceholderData && "opacity-60",
      )}
    >
      <CatalogProductTable
        data={query.data}
        sort={{ sort: search.sort, direction: search.direction }}
        onSort={(sort) => onSearchChange({ ...sort, page: 1 })}
        onOpen={onOpenProduct}
        onOpenGrid={onOpenGrid}
        onPageChange={(page) => onSearchChange({ page })}
      />
    </div>
  );
}

interface CatalogProductListProps {
  supplierId: string;
  search: CatalogListSearch;
  onSearchChange: (change: Partial<CatalogListSearch>) => void;
  onOpenProduct: OpenProduct;
  /** Opens a colour and size grid in its own form. */
  onOpenGrid: OpenGrid;
  onCreateProduct: () => void;
  /** Opens "Sugestões de grade"; shown while grids are on. */
  onOpenGrouping: () => void;
  /** More row actions, after "Ordenar" and before "Mais ações" (the page's "Baixar"). */
  headerActions?: ReactNode;
}

const CreateProductIcon = ACTION_ICONS.createProduct.icon;

/**
 * The row's product actions after "Filtros" and "Ordenar": the page's "Baixar", "Mais ações"
 * (spreadsheet and, with grids on, "Juntar cores e tamanhos") and, last, "Cadastrar produto".
 * A switched-off supplier keeps only the downloads (the server refuses new products too).
 */
function useProductListActions({
  supplierId,
  search,
  productCount,
  canGroup,
  onCreateProduct,
  onOpenGrouping,
}: {
  supplierId: string;
  search: CatalogListSearch;
  productCount: number | undefined;
  /** Grids are on: the supplier can group products already registered. */
  canGroup: boolean;
  onCreateProduct: () => void;
  onOpenGrouping: () => void;
}): { secondary: ReactNode; primary: ReactNode } {
  const canAddProducts = usePanelSupplierCanAddProducts();
  return {
    secondary: (
      <ProductSpreadsheetMenu
        supplierId={supplierId}
        filters={{ status: search.status, query: search.query, fiscal: search.fiscal }}
        productCount={productCount}
        canImport={canAddProducts}
        onOpenGrouping={canAddProducts && canGroup ? onOpenGrouping : undefined}
      />
    ),
    primary: canAddProducts ? <CreateProductButton onCreateProduct={onCreateProduct} /> : undefined,
  };
}

function CreateProductButton({ onCreateProduct }: { onCreateProduct: () => void }) {
  return (
    <Hint label={ACTION_ICONS.createProduct.hint} openOnTap={false}>
      <Button onClick={onCreateProduct}>
        <Icon icon={CreateProductIcon} aria-hidden="true" />
        Cadastrar produto
      </Button>
    </Hint>
  );
}

const SORT_MENU_OPTIONS = SORT_OPTIONS.map((option) => ({
  value: sortKey(option),
  label: option.label,
}));

/** The status group, each option with how many products it holds ("Reprovados · 2"). */
function statusGroup(
  counts: Partial<Record<CatalogStatusFilter, number>> | undefined,
  status: CatalogStatusFilter,
): FilterGroupSpec {
  return {
    key: "status",
    label: "Situação",
    options: STATUS_TABS.map((tab) => {
      const count = counts?.[tab.value];
      return {
        value: tab.value,
        label: count === undefined ? tab.label : `${tab.label} · ${count}`,
      };
    }),
    value: status,
    defaultValue: "all",
  };
}

/**
 * Search on the left; "Filtros" (status) and "Ordenar" as compact buttons on the right, then
 * the page's other actions and, last, its main one.
 */
function CatalogFilters({
  counts,
  search,
  onSearchChange,
  actions,
}: {
  counts: Partial<Record<CatalogStatusFilter, number>> | undefined;
  search: CatalogListSearch;
  onSearchChange: (change: Partial<CatalogListSearch>) => void;
  actions: { secondary: ReactNode; primary: ReactNode };
}) {
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (value) => onSearchChange({ query: value, page: 1 }),
  });
  return (
    <ListToolbar
      search={
        <SearchInput
          label="Buscar produtos"
          placeholder="Buscar por código ou título"
          value={term}
          onValueChange={setTerm}
          maxLength={100}
          className="w-full"
        />
      }
      action={actions.primary}
    >
      <FilterPanel
        groups={[statusGroup(counts, search.status)]}
        onApply={({ groups }) => {
          const status = STATUS_TABS.find((tab) => tab.value === groups.status)?.value ?? "all";
          onSearchChange({ status, page: 1 });
        }}
      />
      <SortMenu
        value={sortKey(search)}
        options={SORT_MENU_OPTIONS}
        onChange={(value) => {
          const option = SORT_OPTIONS.find((candidate) => sortKey(candidate) === value);
          if (option !== undefined) {
            onSearchChange({ sort: option.sort, direction: option.direction, page: 1 });
          }
        }}
      />
      {actions.secondary}
    </ListToolbar>
  );
}

function fiscalFilter(filtering: boolean): Partial<CatalogListSearch> {
  return { fiscal: filtering ? "missing" : "all", page: 1 };
}

export function CatalogProductList({
  supplierId,
  search,
  onSearchChange,
  onOpenProduct,
  onOpenGrid,
  onCreateProduct,
  onOpenGrouping,
  headerActions,
}: CatalogProductListProps) {
  const query = useCatalogProducts(supplierId, search);
  const productActions = useProductListActions({
    supplierId,
    search,
    productCount: query.data?.total,
    canGroup: query.data?.productGridEnabled ?? false,
    onCreateProduct,
    onOpenGrouping,
  });
  const rowActions = {
    secondary: (
      <>
        {headerActions}
        {productActions.secondary}
      </>
    ),
    primary: productActions.primary,
  };
  return (
    <div className="space-y-8">
      <PageHeader title="Produtos" description="Só os aprovados aparecem para os revendedores." />
      <PanelNotice />
      <MissingFiscalNotice
        count={query.data?.missingFiscalCount ?? 0}
        filtering={search.fiscal === "missing"}
        brandHasFiscalDefaults={query.data?.brandHasFiscalDefaults ?? false}
        onFilterChange={(filtering) => onSearchChange(fiscalFilter(filtering))}
      />
      <div className="space-y-4">
        <CatalogFilters
          counts={query.data?.counts}
          search={search}
          onSearchChange={onSearchChange}
          actions={rowActions}
        />
        <div aria-busy={query.isFetching}>
          <CatalogListBody
            query={query}
            search={search}
            onSearchChange={onSearchChange}
            onOpenProduct={onOpenProduct}
            onOpenGrid={onOpenGrid}
            onCreateProduct={onCreateProduct}
          />
        </div>
      </div>
      <RemovedProducts supplierId={supplierId} />
    </div>
  );
}
