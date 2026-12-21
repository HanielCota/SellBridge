import { LayersIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { formatCentsForInput, parseOptionalBrlToCents } from "@sellbridge/shared/money";
import {
  catalogSearchSchema,
  PRODUCT_SORT_LABELS,
  PRODUCT_SORTS,
  type CatalogSearch,
} from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useState, type ReactNode } from "react";
import {
  FilterPanel,
  ListToolbar,
  SortMenu,
  type FilterGroupSpec,
} from "@/components/data/list-toolbar";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SearchInput } from "@/components/data/search-input";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { ReputationPanel } from "@/components/suppliers/reputation-panel";
import {
  SupplierProductCard,
  type SupplierCatalogProduct,
} from "@/components/suppliers/supplier-product-card";
import { SupplierProductSheet } from "@/components/suppliers/supplier-product-sheet";
import { BulkPublishDialog } from "@/components/catalog/bulk-publish-dialog";
import { ACTION_ICONS, CONTROL_HINTS } from "@/components/icons/action-icons";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  supplierCatalogQueryOptions,
  supplierReputationQueryOptions,
} from "@/features/suppliers/suppliers.queries";
import { PUBLISH_NEEDS_STORE_HINT } from "@/features/suppliers/supplier-publish-access";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { normalizeCostRange } from "@/features/catalog/cost-range";
import { saleChannelsOf } from "@/features/listings/profit";
import { useCardPublishDialog } from "@/features/catalog/use-card-publish-dialog";

const ALL_CATEGORIES = "__all__";

export const Route = createFileRoute("/_app/fornecedores/$supplierId")({
  validateSearch: catalogSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, params, deps: search }) =>
    Promise.all([
      prefetchOnServer(context.queryClient, supplierCatalogQueryOptions(params.supplierId, search)),
      prefetchOnServer(context.queryClient, supplierReputationQueryOptions(params.supplierId)),
    ]),
  head: () => ({ meta: [{ title: "Catálogo | SellBridge" }] }),
  component: CatalogPage,
});

const StoresIcon = ACTION_ICONS.stores.icon;

function useCatalogQuery() {
  const { supplierId } = Route.useParams();
  const search = Route.useSearch();
  return useQuery(supplierCatalogQueryOptions(supplierId, search));
}

function CatalogPage() {
  const query = useCatalogQuery();

  if (query.isPending) {
    return <CatalogSkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }

  const { supplier, canPublish } = query.data;
  return (
    <>
      <PageHeader
        back={<BackLink to="/fornecedores" label="Fornecedores" />}
        title={supplier.name}
        description={`${supplier.niche} · ${supplier.city} - ${supplier.state}. ${supplier.description}`}
      />
      <ReputationPanel supplierId={supplier.id} />
      <div className="grid gap-2">
        <CatalogFilters
          categories={query.data.categories}
          action={<SellSupplierLink supplierId={supplier.id} />}
        />
        {canPublish ? null : (
          <p className="text-sm text-muted-foreground sm:text-right">{PUBLISH_NEEDS_STORE_HINT}</p>
        )}
      </div>
      <CatalogResults />
    </>
  );
}

/** The page's action, last in the control row. Same destination as the Lojas tab, so the same icon. */
function SellSupplierLink({ supplierId }: { supplierId: string }) {
  return (
    <Hint label={CONTROL_HINTS.sellSupplier} openOnTap={false}>
      <Button asChild>
        <Link to="/lojas" search={{ fornecedor: supplierId }} hash="adicionar-loja">
          <Icon icon={StoresIcon} weight="bold" aria-hidden="true" />
          Vender os produtos dele
        </Link>
      </Button>
    </Hint>
  );
}

function useCatalogSearchUpdate() {
  const navigate = useNavigate({ from: Route.fullPath });
  return useCallback(
    (patch: Partial<CatalogSearch>) =>
      void navigate({ search: (previous) => ({ ...previous, ...patch, page: 1 }), replace: true }),
    [navigate],
  );
}

/** Whether the reseller narrowed the list, so an empty result means "change the search". */
function hasCatalogFilters(search: CatalogSearch): boolean {
  return (
    search.query !== undefined ||
    search.category !== undefined ||
    search.minCost !== undefined ||
    search.maxCost !== undefined ||
    search.inStock !== undefined
  );
}

type Category = { name: string; slug: string };

const SORT_OPTIONS = PRODUCT_SORTS.map((value) => ({ value, label: PRODUCT_SORT_LABELS[value] }));

function categoryGroup(search: CatalogSearch, categories: readonly Category[]): FilterGroupSpec {
  return {
    key: "category",
    label: "Categoria",
    options: [
      { value: ALL_CATEGORIES, label: "Todas as categorias" },
      ...categories.map((category) => ({ value: category.slug, label: category.name })),
    ],
    value: search.category ?? ALL_CATEGORIES,
    defaultValue: ALL_CATEGORIES,
  };
}

/**
 * Search on the left; the cost range beside it (the filter panel only holds choices, not typed
 * values); category and "Só com estoque" inside "Filtros"; the order inside "Ordenar"; last, the
 * page's action.
 */
function CatalogFilters({
  categories,
  action,
}: {
  readonly categories: readonly Category[];
  readonly action: ReactNode;
}) {
  const search = Route.useSearch();
  const updateSearch = useCatalogSearchUpdate();
  return (
    <ListToolbar search={<CatalogSearchInput />} action={action}>
      <CostRangeInputs
        minCost={search.minCost}
        maxCost={search.maxCost}
        onChange={(range) => updateSearch(range)}
      />
      <FilterPanel
        groups={[categoryGroup(search, categories)]}
        toggles={[{ key: "inStock", label: "Só com estoque", checked: search.inStock === true }]}
        onApply={({ groups, toggles }) =>
          updateSearch({
            category: groups.category === ALL_CATEGORIES ? undefined : groups.category,
            inStock: toggles.inStock === true ? true : undefined,
          })
        }
      />
      <SortMenu
        value={search.sort}
        options={SORT_OPTIONS}
        onChange={(value) => {
          const sort = PRODUCT_SORTS.find((option) => option === value);
          if (sort === undefined) {
            return;
          }
          updateSearch({ sort });
        }}
      />
    </ListToolbar>
  );
}

function CatalogSearchInput() {
  const search = Route.useSearch();
  const updateSearch = useCatalogSearchUpdate();
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => updateSearch({ query }),
  });

  return (
    <SearchInput
      label="Buscar produto"
      placeholder="Buscar por nome ou código"
      className="w-full"
      value={term}
      onValueChange={setTerm}
    />
  );
}

interface CostRangeInputsProps {
  minCost: number | undefined;
  maxCost: number | undefined;
  onChange: (range: { minCost: number | undefined; maxCost: number | undefined }) => void;
}

function CostRangeInputs({ minCost, maxCost, onChange }: CostRangeInputsProps) {
  const [min, setMin] = useState(formatCentsForInput(minCost));
  const [max, setMax] = useState(formatCentsForInput(maxCost));

  function commit() {
    const range = normalizeCostRange({
      minCost: parseOptionalBrlToCents(min),
      maxCost: parseOptionalBrlToCents(max),
    });
    // The fields show the filter that was applied, not what was typed.
    setMin(formatCentsForInput(range.minCost));
    setMax(formatCentsForInput(range.maxCost));
    onChange(range);
  }

  return (
    <div className="flex gap-2">
      <Input
        className="w-24"
        aria-label="Custo mínimo em reais"
        placeholder="Mín. R$"
        inputMode="decimal"
        value={min}
        onChange={(event) => setMin(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commit();
          }
        }}
      />
      <Input
        className="w-24"
        aria-label="Custo máximo em reais"
        placeholder="Máx. R$"
        inputMode="decimal"
        value={max}
        onChange={(event) => setMax(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commit();
          }
        }}
      />
    </div>
  );
}

function NoProducts({ isFiltered }: { isFiltered: boolean }) {
  return isFiltered ? (
    <EmptyState
      icon={LayersIcon}
      title="Nenhum produto com essa busca ou filtro"
      description="Mude a busca ou os filtros."
    />
  ) : (
    <EmptyState
      icon={LayersIcon}
      title="Este fornecedor ainda não tem produtos à venda"
      description="Volte mais tarde ou fale com ele em Suporte."
    />
  );
}

function CatalogResults() {
  const query = useCatalogQuery();
  const { isPublishing, setIsPublishing, dialogProducts, openingId, startPublishing } =
    useCardPublishDialog();
  const [sheetProduct, setSheetProduct] = useState<SupplierCatalogProduct | null>(null);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  if (query.isPending) {
    return <ProductGridSkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  const { supplier, products, canPublish, stores, accountStores } = query.data;
  if (products.items.length === 0) {
    return <NoProducts isFiltered={hasCatalogFilters(search)} />;
  }

  // The margin in the product window is the one her stores with this supplier leave.
  const sellingStores = stores.filter((store) => store.supplierIds.includes(supplier.id));
  return (
    <div className="space-y-4" aria-busy={query.isFetching}>
      <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
        {products.items.map((product) => (
          <li key={product.id}>
            <SupplierProductCard
              product={product}
              canPublish={canPublish}
              opening={openingId === product.id}
              onOpen={() => setSheetProduct(product)}
              onPublishModel={() => void startPublishing(product)}
            />
          </li>
        ))}
      </ul>
      <PaginationBar
        page={products.page}
        totalPages={products.totalPages}
        total={products.total}
        onPageChange={(page) => void navigate({ search: { ...search, page } })}
      />
      <SupplierProductSheet
        product={sheetProduct}
        canPublish={canPublish}
        stores={accountStores}
        channels={saleChannelsOf(canPublish ? sellingStores : accountStores)}
        opening={sheetProduct !== null && openingId === sheetProduct.id}
        onClose={() => setSheetProduct(null)}
        onPublishModel={(product) => void startPublishing(product, () => setSheetProduct(null))}
      />
      <BulkPublishDialog
        open={isPublishing}
        onOpenChange={setIsPublishing}
        products={dialogProducts}
        stores={stores}
      />
    </div>
  );
}

function ProductGridSkeleton() {
  return (
    <output
      className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4"
      aria-busy="true"
      aria-label="Carregando produtos"
    >
      {Array.from({ length: 8 }, (_, index) => (
        <Skeleton key={index} className="aspect-[3/4] rounded-3xl" />
      ))}
    </output>
  );
}

function CatalogSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <Skeleton className="h-16 w-full rounded-xl" />
      <ProductGridSkeleton />
    </div>
  );
}
