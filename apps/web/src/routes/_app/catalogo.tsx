import { Icon } from "@/components/icons/icon";
import { LayersIcon } from "@/components/icons/solar";
import type {
  SellableCatalogProduct,
  StoreCatalogProduct,
} from "@sellbridge/database/repositories";
import {
  DEFAULT_SELLABLE_PRODUCT_SORT,
  SELLABLE_PRODUCT_SORT_LABELS,
  SELLABLE_PRODUCT_SORTS,
  sellableCatalogSearchSchema,
  type SellableCatalogSearch,
  MAX_BULK_PUBLISH,
} from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { BulkPublishDialog } from "@/components/catalog/bulk-publish-dialog";
import { initialGroupDrafts } from "@/features/catalog/bulk-group-drafts";
import {
  getCatalogLooseGroupMembers,
  getCatalogModelMembers,
} from "@/features/catalog/catalog.functions";
import {
  CatalogStorePicker,
  catalogDescription,
  NoStoreNotice,
  NoSupplierState,
  PausedSuppliersNotice,
} from "@/components/catalog/catalog-store-scope";
import { CatalogProductCard } from "@/components/catalog/catalog-product-card";
import { PaginationBar } from "@/components/data/pagination-bar";
import {
  FilterPanel,
  ListToolbar,
  SortMenu,
  type FilterGroupSpec,
  type FilterToggleSpec,
} from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { SelectionBar } from "@/components/data/selection-bar";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { sellableCatalogQueryOptions } from "@/features/catalog/catalog.queries";
import { saleChannelsOf, type SaleChannels } from "@/features/listings/profit";
import { useSelection, type Selection } from "@/hooks/use-selection";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { feeScheduleQueryOptions } from "@/features/reports/fee-schedule.queries";
import { prefetchOnServer } from "@/lib/prefetch";

export const Route = createFileRoute("/_app/catalogo")({
  validateSearch: sellableCatalogSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    Promise.all([
      prefetchOnServer(context.queryClient, sellableCatalogQueryOptions(search)),
      // The cards' margin and the bulk dialog's receipt count every fee the server charges.
      prefetchOnServer(context.queryClient, feeScheduleQueryOptions),
    ]),
  head: () => ({ meta: [{ title: "Catálogo | SellBridge" }] }),
  component: CatalogPage,
});

const PublishIcon = ACTION_ICONS.publish.icon;
const SuppliersIcon = ACTION_ICONS.suppliers.icon;

function useCatalogQuery() {
  return useQuery(sellableCatalogQueryOptions(Route.useSearch()));
}

type CatalogData = NonNullable<ReturnType<typeof useCatalogQuery>["data"]>;

function useUpdateSearch() {
  const navigate = useNavigate({ from: Route.fullPath });
  return (patch: Partial<SellableCatalogSearch>) =>
    void navigate({ search: (previous) => ({ ...previous, ...patch, page: 1 }), replace: true });
}

function CatalogSearchInput() {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => updateSearch({ query }),
  });
  return (
    <SearchInput
      label="Buscar produto"
      placeholder="Buscar por produto ou código"
      className="w-full"
      maxLength={100}
      value={term}
      onValueChange={setTerm}
    />
  );
}

const SORT_OPTIONS = SELLABLE_PRODUCT_SORTS.map((sort) => ({
  value: sort,
  label: SELLABLE_PRODUCT_SORT_LABELS[sort],
}));

function toSellableSort(value: string | undefined) {
  return SELLABLE_PRODUCT_SORTS.find((option) => option === value) ?? DEFAULT_SELLABLE_PRODUCT_SORT;
}

const ALL_VALUE = "all";

/** Supplier (with 2 or more in the store), category and the two on/off filters, in one panel. */
function catalogFilterGroups(data: CatalogData, search: SellableCatalogSearch): FilterGroupSpec[] {
  const category: FilterGroupSpec = {
    key: "category",
    label: "Categoria",
    options: [
      { value: ALL_VALUE, label: "Todas as categorias" },
      ...data.categories.map((item) => ({ value: item.slug, label: item.name })),
    ],
    value: search.category ?? ALL_VALUE,
    defaultValue: ALL_VALUE,
  };
  if (data.suppliers.length < 2) return [category];
  const supplier: FilterGroupSpec = {
    key: "supplier",
    label: "Fornecedor",
    options: [
      { value: ALL_VALUE, label: "Todos" },
      ...data.suppliers.map((item) => ({ value: item.id, label: item.name })),
    ],
    value: data.supplierFilter ?? ALL_VALUE,
    defaultValue: ALL_VALUE,
  };
  return [supplier, category];
}

function catalogToggles(search: SellableCatalogSearch): FilterToggleSpec[] {
  return [
    { key: "inStock", label: "Só com estoque", checked: search.inStock === true },
    { key: "unpublished", label: "Ocultar publicados", checked: search.unpublished === true },
  ];
}

function chosen(value: string | undefined): string | undefined {
  return value === undefined || value === ALL_VALUE ? undefined : value;
}

/** Search on the left; the store, "Filtros" and "Ordenar" as compact buttons on the right. */
function CatalogFilters({ data }: { data: CatalogData }) {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  const storePicker = (
    <CatalogStorePicker
      stores={data.scopeStores}
      value={data.scope.storeId}
      onChange={(store) => updateSearch({ store, supplier: undefined })}
    />
  );
  // With no supplier to show, the search and filters would do nothing: only the store picker stays.
  if (data.suppliers.length === 0) return storePicker;
  return (
    <ListToolbar search={<CatalogSearchInput />} action={<SupplierPageLink data={data} />}>
      {storePicker}
      <FilterPanel
        groups={catalogFilterGroups(data, search)}
        toggles={catalogToggles(search)}
        onApply={({ groups, toggles }) =>
          updateSearch({
            supplier: chosen(groups.supplier),
            category: chosen(groups.category),
            inStock: toggles.inStock === true ? true : undefined,
            unpublished: toggles.unpublished === true ? true : undefined,
          })
        }
      />
      <SortMenu
        value={search.sort}
        options={SORT_OPTIONS}
        onChange={(sort) => updateSearch({ sort: toSellableSort(sort) })}
      />
    </ListToolbar>
  );
}

function productId(product: StoreCatalogProduct): string {
  return product.id;
}

const SELECTION_LIMIT_MESSAGE = `Dá para publicar até ${MAX_BULK_PUBLISH} produtos por vez`;

/** The channel of the store the catalog is for; Mercado Livre before a store is picked. */
function catalogChannels(data: CatalogData): SaleChannels {
  const store = data.scopeStores.find((option) => option.id === data.scope.storeId);
  return saleChannelsOf(store === undefined ? [] : [store]);
}

function ProductGrid({
  data,
  selection,
  loadingNext,
  onPublishModel,
}: {
  data: CatalogData;
  selection: Selection<StoreCatalogProduct>;
  loadingNext: boolean;
  onPublishModel: (product: StoreCatalogProduct) => void;
}) {
  const channels = catalogChannels(data);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  function select(product: StoreCatalogProduct, isSelected: boolean) {
    if (isSelected && selection.selected.size >= MAX_BULK_PUBLISH) {
      toast.info(SELECTION_LIMIT_MESSAGE, { id: "selection-limit" });
      return;
    }
    selection.toggle(product, isSelected);
  }
  return (
    <>
      {/* A new set of cards (filter, page) settles in again; the same cards refreshed stay still,
          and the old ones dim while the next set loads. */}
      <ul
        key={data.products.items.map((product) => product.id).join()}
        className={cn(
          "motion-grid grid grid-cols-2 gap-3 transition-opacity motion-reduce:transition-none sm:gap-4 lg:grid-cols-3 xl:grid-cols-4",
          loadingNext && "opacity-60",
        )}
        aria-busy={loadingNext}
      >
        {data.products.items.map((product) => (
          <li key={product.id} className="row-span-2 grid grid-cols-1 grid-rows-subgrid gap-y-0">
            <CatalogProductCard
              product={product}
              channels={channels}
              selected={selection.isSelected(product.id)}
              onSelectedChange={(isSelected) => select(product, isSelected)}
              onPublishModel={() => onPublishModel(product)}
            />
          </li>
        ))}
      </ul>
      <PaginationBar
        page={data.products.page}
        totalPages={data.products.totalPages}
        total={data.products.total}
        onPageChange={(page) => void navigate({ search: { ...search, page } })}
      />
    </>
  );
}

function hasActiveFilters(search: SellableCatalogSearch): boolean {
  return (
    search.query !== undefined ||
    search.supplier !== undefined ||
    search.category !== undefined ||
    search.inStock !== undefined ||
    search.unpublished !== undefined
  );
}

function NoProducts() {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  if (!hasActiveFilters(search)) {
    return (
      <EmptyState
        icon={LayersIcon}
        title="Este fornecedor ainda não tem produtos à venda"
        description="Volte mais tarde ou fale com ele em Suporte."
      />
    );
  }
  return (
    <EmptyState
      icon={LayersIcon}
      title="Nenhum produto com essa busca ou filtro"
      description="Mude a busca ou limpe os filtros."
      action={
        <Button
          variant="outline"
          onClick={() =>
            updateSearch({
              query: undefined,
              supplier: undefined,
              category: undefined,
              inStock: undefined,
              unpublished: undefined,
            })
          }
        >
          Limpar filtros
        </Button>
      }
    />
  );
}

/**
 * Decision of 04/12/2026: the picked products open the full publish screen one at a time
 * ("Produto 2 de 5"). Sizes and colours of one product still go through the dialog first, where
 * they join into one listing.
 */
function usePublishSelected(openGroupingDialog: (products: SellableCatalogProduct[]) => void) {
  const navigate = useNavigate();
  return async (products: readonly StoreCatalogProduct[]) => {
    const [first] = products;
    if (first === undefined) {
      return;
    }
    const modelIds = [
      ...new Set(products.flatMap((product) => (product.model === null ? [] : product.model.id))),
    ];
    const looseIds = [
      ...new Set(products.flatMap((product) => product.looseGroup?.productIds ?? [])),
    ];
    if (modelIds.length > 0 || looseIds.length > 0) {
      const [models, loose] = await Promise.all([
        modelIds.length > 0 ? getCatalogModelMembers({ data: { modelIds } }) : [],
        looseIds.length > 0 ? getCatalogLooseGroupMembers({ data: { productIds: looseIds } }) : [],
      ]);
      const plain = products.filter(
        (product) => product.model === null && product.looseGroup == null,
      );
      openGroupingDialog([...plain, ...loose, ...models]);
      return;
    }
    if (initialGroupDrafts(products).length > 0) {
      openGroupingDialog([...products]);
      return;
    }
    void navigate({
      to: "/publicacoes/nova",
      search: { productId: first.id, fila: products.map((product) => product.id) },
    });
  };
}

/** The publish dialog's products, loaded (a model card's colours and sizes) before it opens. */
function usePublishDialog() {
  const [isPublishing, setIsPublishing] = useState(false);
  const [dialogProducts, setDialogProducts] = useState<SellableCatalogProduct[]>([]);
  const [isOpening, setIsOpening] = useState(false);
  const startPublishing = usePublishSelected((products) => {
    setDialogProducts(products);
    setIsPublishing(true);
  });
  async function startQueue(products: readonly StoreCatalogProduct[]) {
    if (isOpening) {
      return;
    }
    setIsOpening(true);
    try {
      await startPublishing(products);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setIsOpening(false);
    }
  }
  return { isPublishing, setIsPublishing, dialogProducts, isOpening, startQueue };
}

/**
 * The selection lives above the grid, so it survives a search with no results and the
 * products picked on other pages can still be published.
 */
function CatalogResults({ data, loadingNext }: { data: CatalogData; loadingNext: boolean }) {
  const search = Route.useSearch();
  const selection = useSelection(productId, { limit: MAX_BULK_PUBLISH });
  const { isPublishing, setIsPublishing, dialogProducts, isOpening, startQueue } =
    usePublishDialog();
  const { items, total, totalPages } = data.products;
  // A page past the end (old link, products gone) jumps to the last page that has products.
  if (items.length === 0 && total > 0 && search.page > totalPages) {
    return <Navigate from={Route.fullPath} search={{ ...search, page: totalPages }} replace />;
  }
  if (data.suppliers.length === 0) {
    return (
      <NoSupplierState
        scope={data.scope}
        pausedSupplierNames={data.pausedSuppliers.map((supplier) => supplier.name)}
      />
    );
  }
  return (
    <>
      {items.length === 0 ? (
        <NoProducts />
      ) : (
        <ProductGrid
          data={data}
          selection={selection}
          loadingNext={loadingNext}
          onPublishModel={(product) => void startQueue([product])}
        />
      )}
      <SelectionBar
        label="Produtos selecionados"
        count={selection.selected.size}
        countLabel={{ one: "selecionado", other: "selecionados" }}
        onClear={selection.clear}
      >
        <Hint label={ACTION_ICONS.publish.hint} openOnTap={false}>
          <Button
            size="sm"
            disabled={isOpening}
            onClick={() => void startQueue([...selection.selected.values()])}
          >
            <Icon icon={PublishIcon} aria-hidden="true" />
            {isOpening ? "Abrindo..." : "Publicar selecionados"}
          </Button>
        </Hint>
      </SelectionBar>
      <BulkPublishDialog
        open={isPublishing}
        onOpenChange={setIsPublishing}
        onBatchDone={selection.clear}
        products={dialogProducts}
        stores={data.stores}
      />
    </>
  );
}

/** The cards in their own shape while the catalog loads: photo, supplier and title, price, button. */
function CatalogSkeleton() {
  return (
    <output
      className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4"
      aria-busy="true"
      aria-label="Carregando produtos"
    >
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="surface-card overflow-hidden rounded-3xl bg-card">
          <Skeleton className="aspect-[16/10] rounded-none" />
          <div className="space-y-3 p-4">
            <div className="space-y-1.5">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-4 w-full" />
            </div>
            <div className="space-y-1.5">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-3.5 w-40 max-w-full" />
            </div>
            <Skeleton className="h-10 w-full rounded-xl" />
          </div>
        </div>
      ))}
    </output>
  );
}

/** The suppliers the list shows: the filtered one, or every active supplier of the scope. */
function shownSuppliers(data: CatalogData): CatalogData["suppliers"] {
  if (data.supplierFilter === null) {
    return data.suppliers;
  }
  return data.suppliers.filter((supplier) => supplier.id === data.supplierFilter);
}

/** The page of the one supplier the catalog shows; with several, the filter picks one first. */
function SupplierPageLink({ data }: { data: CatalogData | undefined }) {
  const shown = data === undefined ? [] : shownSuppliers(data);
  const [supplier] = shown;
  if (supplier === undefined || shown.length > 1) {
    return null;
  }
  return (
    <Hint label={ACTION_ICONS.suppliers.hint} openOnTap={false}>
      <Button asChild variant="outline">
        <Link to="/fornecedores/$supplierId" params={{ supplierId: supplier.id }}>
          <Icon icon={SuppliersIcon} aria-hidden="true" />
          Ver fornecedor
        </Link>
      </Button>
    </Hint>
  );
}

function headerDescription(data: CatalogData | undefined): string {
  if (data === undefined) {
    return "Marque vários produtos e publique de uma vez.";
  }
  const store = data.scopeStores.find((option) => option.id === data.scope.storeId);
  const names = shownSuppliers(data).map((supplier) => supplier.name);
  return catalogDescription(data.scope, names, store?.shopName ?? null);
}

function CatalogPage() {
  const query = useCatalogQuery();
  return (
    <>
      <PageHeader title="Catálogo" description={headerDescription(query.data)} />
      {query.data?.scope.kind === "starter" && query.data.suppliers.length > 0 ? (
        <NoStoreNotice />
      ) : null}
      {query.data !== undefined && query.data.suppliers.length > 0 ? (
        <PausedSuppliersNotice
          names={query.data.pausedSuppliers.map((supplier) => supplier.name)}
        />
      ) : null}
      {query.isPending ? <CatalogSkeleton /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {query.isSuccess ? (
        <>
          <CatalogFilters data={query.data} />
          {/* Keyed by store: a selection made for another store's supplier never carries over. */}
          <CatalogResults
            key={query.data.scope.storeId ?? "starter"}
            data={query.data}
            loadingNext={query.isPlaceholderData}
          />
        </>
      ) : null}
    </>
  );
}
