import { Icon } from "@/components/icons/icon";
import { PackageIcon } from "@hugeicons/core-free-icons";
import type { StoreCatalogProduct } from "@sellbridge/database/repositories";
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
import {
  CatalogStorePicker,
  catalogDescription,
  NoStoreNotice,
  NoSupplierState,
  PausedSuppliersNotice,
} from "@/components/catalog/catalog-store-scope";
import { CatalogProductCard } from "@/components/catalog/catalog-product-card";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SearchInput } from "@/components/data/search-input";
import { SelectionBar } from "@/components/data/selection-bar";
import { ACTION_ICONS, CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { sellableCatalogQueryOptions } from "@/features/catalog/catalog.queries";
import { saleChannelsOf, type SaleChannels } from "@/features/listings/profit";
import { useSelection, type Selection } from "@/hooks/use-selection";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { feeScheduleQueryOptions } from "@/features/reports/fee-schedule.queries";
import { prefetchOnServer } from "@/lib/prefetch";

const ALL = "__all__";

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
      className="min-w-0 flex-1 sm:min-w-60"
      maxLength={100}
      value={term}
      onValueChange={setTerm}
    />
  );
}

function FilterSelect({
  label,
  value,
  allLabel,
  options,
  onChange,
}: {
  label: string;
  value: string | undefined;
  allLabel?: string;
  options: { value: string; label: string }[];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <Select
      value={value ?? ALL}
      onValueChange={(next) => onChange(next === ALL ? undefined : next)}
    >
      <SelectTrigger className="w-full sm:w-auto sm:min-w-44" aria-label={label}>
        <SelectValue>
          {options.find((option) => option.value === value)?.label ?? allLabel}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {allLabel ? <SelectItem value={ALL}>{allLabel}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function FilterCheckbox({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  /** What the filter leaves out, shown on hover. */
  hint: string;
  checked: boolean;
  onChange: (checked: true | undefined) => void;
}) {
  return (
    <Hint label={hint} openOnTap={false}>
      <div className="flex h-10 items-center gap-2">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(next) => onChange(next === true ? true : undefined)}
        />
        <Label htmlFor={id} className="font-normal">
          {label}
        </Label>
      </div>
    </Hint>
  );
}

/** The store picker and its grid cell, left out entirely with fewer than 2 stores (no empty gap). */
function StorePickerSlot({ data }: { data: CatalogData }) {
  const updateSearch = useUpdateSearch();
  if (data.scopeStores.length < 2) {
    return null;
  }
  return (
    <div className="col-span-2 sm:col-span-1">
      <CatalogStorePicker
        stores={data.scopeStores}
        value={data.scope.storeId}
        onChange={(store) => updateSearch({ store, supplier: undefined })}
      />
    </div>
  );
}

/** With 2 or more suppliers in the store, the reseller can look at one of them at a time. */
function SupplierFilter({ data }: { data: CatalogData }) {
  const updateSearch = useUpdateSearch();
  if (data.suppliers.length < 2) {
    return null;
  }
  return (
    <FilterSelect
      label="Fornecedor"
      value={data.supplierFilter ?? undefined}
      allLabel="Todos os fornecedores"
      options={data.suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))}
      onChange={(supplier) => updateSearch({ supplier })}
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

function CatalogFilters({ data }: { data: CatalogData }) {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  // With no supplier to show, the search and filters would do nothing: only the store picker stays.
  if (data.suppliers.length === 0) {
    return (
      <CatalogStorePicker
        stores={data.scopeStores}
        value={data.scope.storeId}
        onChange={(store) => updateSearch({ store, supplier: undefined })}
      />
    );
  }
  return (
    <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap sm:gap-3">
      <StorePickerSlot data={data} />
      <div className="col-span-2 flex sm:flex-1">
        <CatalogSearchInput />
      </div>
      <SupplierFilter data={data} />
      <FilterSelect
        label="Categoria"
        value={search.category}
        allLabel="Todas as categorias"
        options={data.categories.map((category) => ({
          value: category.slug,
          label: category.name,
        }))}
        onChange={(category) => updateSearch({ category })}
      />
      <FilterSelect
        label="Ordenar"
        value={search.sort}
        options={SORT_OPTIONS}
        onChange={(sort) => updateSearch({ sort: toSellableSort(sort) })}
      />
      <FilterCheckbox
        id="in-stock"
        label="Só com estoque"
        hint={CONTROL_HINTS.inStockOnly}
        checked={search.inStock === true}
        onChange={(inStock) => updateSearch({ inStock })}
      />
      <FilterCheckbox
        id="unpublished"
        label="Ocultar publicados"
        hint={CONTROL_HINTS.hidePublished}
        checked={search.unpublished === true}
        onChange={(unpublished) => updateSearch({ unpublished })}
      />
    </div>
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
}: {
  data: CatalogData;
  selection: Selection<StoreCatalogProduct>;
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
      <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
        {data.products.items.map((product) => (
          <li key={product.id} className="row-span-2 grid grid-cols-1 grid-rows-subgrid gap-y-0">
            <CatalogProductCard
              product={product}
              channels={channels}
              selected={selection.isSelected(product.id)}
              onSelectedChange={(isSelected) => select(product, isSelected)}
            />
          </li>
        ))}
      </ul>
      <PaginationBar
        page={data.products.page}
        totalPages={data.products.totalPages}
        total={data.products.total}
        itemLabel={{ one: "produto", other: "produtos" }}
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
        icon={PackageIcon}
        title="Este fornecedor ainda não tem produtos à venda"
        description="Volte mais tarde ou fale com ele em Suporte."
      />
    );
  }
  return (
    <EmptyState
      icon={PackageIcon}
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
 * The selection lives above the grid, so it survives a search with no results and the
 * products picked on other pages can still be published.
 */
function CatalogResults({ data }: { data: CatalogData }) {
  const search = Route.useSearch();
  const selection = useSelection(productId, { limit: MAX_BULK_PUBLISH });
  const [isPublishing, setIsPublishing] = useState(false);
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
      {items.length === 0 ? <NoProducts /> : <ProductGrid data={data} selection={selection} />}
      <SelectionBar
        label="Produtos selecionados"
        count={selection.selected.size}
        countLabel={{ one: "selecionado", other: "selecionados" }}
        onClear={selection.clear}
      >
        <Hint label={ACTION_ICONS.publish.hint} openOnTap={false}>
          <Button size="sm" onClick={() => setIsPublishing(true)}>
            <Icon icon={PublishIcon} aria-hidden="true" />
            Publicar selecionados
          </Button>
        </Hint>
      </SelectionBar>
      <BulkPublishDialog
        open={isPublishing}
        onOpenChange={setIsPublishing}
        onBatchDone={selection.clear}
        products={[...selection.selected.values()]}
        stores={data.stores}
      />
    </>
  );
}

function CatalogSkeleton() {
  return (
    <output
      className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4"
      aria-busy="true"
      aria-label="Carregando produtos"
    >
      {Array.from({ length: 8 }, (_, index) => (
        <Skeleton key={index} className="aspect-[3/4] rounded-3xl" />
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
      <PageHeader
        title="Catálogo"
        description={headerDescription(query.data)}
        actions={<SupplierPageLink data={query.data} />}
      />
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
          <CatalogResults key={query.data.scope.storeId ?? "starter"} data={query.data} />
        </>
      ) : null}
    </>
  );
}
