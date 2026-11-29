import { Icon } from "@/components/icons/icon";
import { TagPriceIcon } from "@/components/icons/solar";
import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import {
  LISTING_SORT_LABELS,
  LISTING_FILTER_STATUSES,
  LISTING_SORTS,
  type ListingFilterStatus,
  type ListingsSearch,
  listingsSearchSchema,
  MAX_LISTING_BATCH,
} from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { PaginationBar } from "@/components/data/pagination-bar";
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
import { BulkActionsBar } from "@/components/listings/bulk-actions-bar";
import { ListingCard } from "@/components/listings/listing-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { listingsQueryOptions } from "@/features/listings/listings.queries";
import { useSelection } from "@/hooks/use-selection";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { feeScheduleQueryOptions } from "@/features/reports/fee-schedule.queries";
import { prefetchOnServer } from "@/lib/prefetch";
import { ACTION_ICONS, CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";

/** The catalog's grid, so a product looks the same before and after it is published. */
const GRID = "grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4";
const SKELETON_CARDS = 6;

export const Route = createFileRoute("/_app/publicacoes/")({
  validateSearch: listingsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    Promise.all([
      prefetchOnServer(context.queryClient, listingsQueryOptions(search)),
      // The cards' margin and the price dialog count every fee the server charges.
      prefetchOnServer(context.queryClient, feeScheduleQueryOptions),
    ]),
  head: () => ({ meta: [{ title: "Publicações | SellBridge" }] }),
  component: ListingsPage,
});

const PublishIcon = ACTION_ICONS.publish.icon;

function listingId(row: ListingOverviewRow): string {
  return row.listingId;
}

function useListingsQuery() {
  return useQuery(listingsQueryOptions(Route.useSearch()));
}

type ListingsPageData = NonNullable<ReturnType<typeof useListingsQuery>["data"]>;

/** Changes filters from the first page, replacing history so Back leaves the page. */
function useUpdateSearch() {
  const navigate = useNavigate({ from: Route.fullPath });
  return (patch: Partial<ListingsSearch>) =>
    void navigate({ search: (previous) => ({ ...previous, ...patch, page: 1 }), replace: true });
}

/** The page's action, at the end of the filter row: publishing starts from the catalog. */
function PublishProductsLink() {
  return (
    <Hint label={CONTROL_HINTS.publishFromCatalog} openOnTap={false}>
      <Button asChild>
        <Link to="/catalogo">
          <Icon icon={PublishIcon} aria-hidden="true" />
          Publicar produtos
        </Link>
      </Button>
    </Hint>
  );
}

function ListingsPage() {
  return (
    <>
      <PageHeader title="Publicações" description="Seus produtos e onde cada um está no ar." />
      <ListingsToolbar />
      <ListingsGrid />
    </>
  );
}

const STATUS_LABELS: Readonly<Record<"all" | ListingFilterStatus, string>> = {
  all: "Todas",
  published: "No ar",
  error: "Com erro",
  paused: "Pausadas",
};

/** The status filter, each option with how many listings it holds ("Com erro · 3"). */
function statusGroup(search: ListingsSearch, data: ListingsPageData | undefined): FilterGroupSpec {
  const counts = data?.statusCounts;
  const withCount = (key: "all" | ListingFilterStatus) =>
    counts === undefined ? STATUS_LABELS[key] : `${STATUS_LABELS[key]} · ${counts[key]}`;
  return {
    key: "status",
    label: "Status",
    options: (["all", ...LISTING_FILTER_STATUSES] as const).map((key) => ({
      value: key,
      label: withCount(key),
    })),
    value: search.status ?? "all",
    defaultValue: "all",
  };
}

const SORT_OPTIONS = LISTING_SORTS.map((option) => ({
  value: option,
  label: LISTING_SORT_LABELS[option],
}));

/** Search on the left; "Filtros" (status) and "Ordenar" as compact buttons on the right. */
function ListingsToolbar() {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  const query = useListingsQuery();
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (value) => updateSearch({ query: value }),
  });
  return (
    <ListToolbar
      action={<PublishProductsLink />}
      search={
        <SearchInput
          label="Buscar publicação"
          placeholder="Buscar produto"
          className="w-full"
          value={term}
          onValueChange={setTerm}
        />
      }
    >
      <FilterPanel
        groups={[statusGroup(search, query.data)]}
        onApply={({ groups }) => {
          const status = LISTING_FILTER_STATUSES.find((option) => option === groups.status);
          updateSearch({ status });
        }}
      />
      <SortMenu
        value={search.sort ?? "recent"}
        options={SORT_OPTIONS}
        onChange={(value) => {
          const chosen = LISTING_SORTS.find((option) => option === value);
          updateSearch({ sort: chosen === "recent" ? undefined : chosen });
        }}
      />
    </ListToolbar>
  );
}

function ListingsGrid() {
  const search = Route.useSearch();
  const query = useListingsQuery();

  if (query.isPending) {
    return (
      <output className={GRID} aria-label="Carregando publicações">
        {Array.from({ length: SKELETON_CARDS }, (_, index) => (
          <Skeleton key={index} className="h-80 rounded-3xl" />
        ))}
      </output>
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data.items.length === 0) {
    const isFiltered = search.query !== undefined || search.status !== undefined;
    return (
      <EmptyState
        icon={TagPriceIcon}
        title={isFiltered ? "Nenhuma publicação nesse filtro" : "Você ainda não publicou produtos"}
        description={
          isFiltered
            ? "Mude a busca ou escolha outra situação."
            : "Escolha produtos no catálogo e publique nas suas lojas."
        }
        action={
          isFiltered ? null : (
            <Button asChild>
              <Link to="/catalogo">Ver catálogo</Link>
            </Button>
          )
        }
      />
    );
  }
  return <ListingsCards data={query.data} />;
}

function ListingsCards({ data }: { data: ListingsPageData }) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const selection = useSelection(listingId, { limit: MAX_LISTING_BATCH });
  const pageById = new Map(data.items.map((row) => [row.listingId, row]));
  // Prefer the fresh row from the current page so optimistic status changes show up.
  const selectedRows = [...selection.selected.values()].map(
    (row) => pageById.get(row.listingId) ?? row,
  );
  return (
    <>
      <ul className={GRID} aria-label="Publicações">
        {data.items.map((row) => (
          <li key={row.listingId} className="flex min-w-0">
            <ListingCard
              row={row}
              selected={selection.isSelected(row.listingId)}
              onSelectedChange={(checked) => {
                if (checked && selection.selected.size >= MAX_LISTING_BATCH) {
                  toast.info(`Dá para selecionar até ${MAX_LISTING_BATCH} publicações por vez`, {
                    id: "selection-limit",
                  });
                  return;
                }
                selection.toggle(row, checked);
              }}
            />
          </li>
        ))}
      </ul>
      <PaginationBar
        page={data.page}
        totalPages={data.totalPages}
        total={data.total}
        itemLabel={{ one: "produto", other: "produtos" }}
        onPageChange={(page) => void navigate({ search: { ...search, page } })}
      />
      <BulkActionsBar rows={selectedRows} onClear={selection.clear} />
    </>
  );
}
