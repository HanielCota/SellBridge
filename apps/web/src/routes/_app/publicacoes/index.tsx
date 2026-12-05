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
import { GroupedListingCard } from "@/components/listings/grouped-listing-card";
import { ListingCard } from "@/components/listings/listing-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { type ListingCardEntry, listingCardEntries } from "@/features/listings/listing-groups";
import { listingsQueryOptions } from "@/features/listings/listings.queries";
import { useSelection } from "@/hooks/use-selection";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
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

/** A card in its own shape while the page loads: photo, store and title, price, sales line. */
function ListingsSkeleton() {
  return (
    <output className={GRID} aria-label="Carregando publicações">
      {Array.from({ length: SKELETON_CARDS }, (_, index) => (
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
            <div className="flex items-center justify-between gap-3">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-7 w-24" />
            </div>
            <Skeleton className="h-9 w-32 rounded-xl" />
          </div>
        </div>
      ))}
    </output>
  );
}

function ListingsGrid() {
  const search = Route.useSearch();
  const query = useListingsQuery();

  if (query.isPending) {
    return <ListingsSkeleton />;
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
  return <ListingsCards data={query.data} loadingNext={query.isPlaceholderData} />;
}

function entryKey(entry: ListingCardEntry): string {
  return entry.kind === "group" ? entry.family.id : entry.row.listingId;
}

function entryRows(entry: ListingCardEntry): readonly ListingOverviewRow[] {
  return entry.kind === "group" ? entry.rows : [entry.row];
}

/** A plain listing's card, or one card for every colour of a grouped ad. */
function EntryCard({
  entry,
  selected,
  onSelectedChange,
}: {
  entry: ListingCardEntry;
  selected: boolean;
  onSelectedChange: (checked: boolean) => void;
}) {
  if (entry.kind === "group") {
    return (
      <GroupedListingCard
        family={entry.family}
        rows={entry.rows}
        selected={selected}
        onSelectedChange={onSelectedChange}
      />
    );
  }
  return <ListingCard row={entry.row} selected={selected} onSelectedChange={onSelectedChange} />;
}

function ListingsCards({ data, loadingNext }: { data: ListingsPageData; loadingNext: boolean }) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const selection = useSelection(listingId, { limit: MAX_LISTING_BATCH });
  const entries = listingCardEntries(data.items);
  /** A grouped card selects or clears all its colours together. */
  function selectRows(rows: readonly ListingOverviewRow[], checked: boolean) {
    const adding = rows.filter((row) => !selection.isSelected(row.listingId)).length;
    if (checked && selection.selected.size + adding > MAX_LISTING_BATCH) {
      toast.info(`Dá para selecionar até ${MAX_LISTING_BATCH} publicações por vez`, {
        id: "selection-limit",
      });
      return;
    }
    for (const row of rows) {
      selection.toggle(row, checked);
    }
  }
  const pageById = new Map(data.items.map((row) => [row.listingId, row]));
  // Prefer the fresh row from the current page so optimistic status changes show up.
  const selectedRows = [...selection.selected.values()].map(
    (row) => pageById.get(row.listingId) ?? row,
  );
  return (
    <>
      {/* A new set of cards (filter, page) enters again; the same cards refreshed stay still, and
          the old ones dim while the next set loads. */}
      <ul
        key={entries.map(entryKey).join()}
        className={cn(
          GRID,
          "motion-grid transition-opacity motion-reduce:transition-none",
          loadingNext && "opacity-60",
        )}
        aria-label="Publicações"
        aria-busy={loadingNext}
      >
        {entries.map((entry) => (
          // A grouped ad lists its colours: it takes two columns so each colour keeps one line.
          <li
            key={entryKey(entry)}
            className={cn("flex min-w-0", entry.kind === "group" && "col-span-2")}
          >
            <EntryCard
              entry={entry}
              selected={entryRows(entry).every((row) => selection.isSelected(row.listingId))}
              onSelectedChange={(checked) => selectRows(entryRows(entry), checked)}
            />
          </li>
        ))}
      </ul>
      <PaginationBar
        page={data.page}
        totalPages={data.totalPages}
        total={data.total}
        onPageChange={(page) => void navigate({ search: { ...search, page } })}
      />
      <BulkActionsBar rows={selectedRows} onClear={selection.clear} />
    </>
  );
}
