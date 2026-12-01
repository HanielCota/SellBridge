import { LayersIcon, ShopIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import {
  SUPPLIER_SORT_LABELS,
  SUPPLIER_SORTS,
  supplierListSearchSchema,
} from "@sellbridge/shared/schemas";
import { stateSchema } from "@sellbridge/shared/brazilian-states";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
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
import { ReputationSummary } from "@/components/suppliers/reputation";
import { SupplierLogo } from "@/components/suppliers/supplier-logo";
import {
  ALL_CITIES,
  locationGroups,
  locationOf,
} from "@/components/suppliers/supplier-location-filters";
import { ALL_STATES } from "@/components/suppliers/supplier-state-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { listSuppliers } from "@/features/suppliers/suppliers.functions";
import { stateCitiesQueryOptions } from "@/features/cities/cities.queries";
import { suppliersQueryOptions } from "@/features/suppliers/suppliers.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { cn } from "@/lib/utils";

const ALL_OPTION = "__all__";

export const Route = createFileRoute("/_app/fornecedores/")({
  validateSearch: supplierListSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    prefetchOnServer(context.queryClient, suppliersQueryOptions(search)),
  head: () => ({ meta: [{ title: "Fornecedores | SellBridge" }] }),
  component: SuppliersPage,
});

function SuppliersPage() {
  const search = Route.useSearch();
  return (
    <>
      <PageHeader
        title="Fornecedores"
        description="Fornecedores de todo o Brasil, com a nota de quem já vendeu os produtos deles."
      />
      <SupplierFilters />
      <SupplierList search={search} />
    </>
  );
}

type SupplierSearch = ReturnType<typeof Route.useSearch>;
const SORT_OPTIONS = SUPPLIER_SORTS.map((value) => ({
  value,
  label: SUPPLIER_SORT_LABELS[value],
}));

function nicheGroup(search: SupplierSearch, niches: readonly string[]): FilterGroupSpec {
  return {
    key: "niche",
    label: "Nicho",
    options: [
      { value: ALL_OPTION, label: "Todos" },
      ...niches.map((niche) => ({ value: niche, label: niche })),
    ],
    value: search.niche ?? ALL_OPTION,
    defaultValue: ALL_OPTION,
  };
}

/** Every city of the state picked in the panel, loaded as soon as it is picked. */
function useCitiesOfDraftState(appliedState: string) {
  const [draftState, setDraftState] = useState<string>(appliedState);
  const parsed = stateSchema.safeParse(draftState);
  const cities = useQuery(stateCitiesQueryOptions(parsed.success ? parsed.data : null)).data?.map(
    (city) => city.name,
  );
  return { cities, setDraftState };
}

/** Search on the left; niche and place inside "Filtros"; the order inside "Ordenar". */
function SupplierFilters() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data } = useQuery({
    ...suppliersQueryOptions(search),
    placeholderData: keepPreviousData,
  });
  const appliedLocation = { state: search.state ?? ALL_STATES, city: search.city ?? ALL_CITIES };
  const { cities, setDraftState } = useCitiesOfDraftState(appliedLocation.state);
  const niche = nicheGroup(search, data?.niches ?? []);
  const update = (patch: Partial<SupplierSearch>) =>
    void navigate({ search: (previous) => ({ ...previous, ...patch }), replace: true });
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => update({ query }),
  });
  return (
    <ListToolbar
      search={
        <SearchInput
          label="Buscar por nicho ou produto"
          placeholder="Buscar nicho ou produto"
          className="w-full"
          value={term}
          onValueChange={setTerm}
        />
      }
    >
      <FilterPanel
        groups={[niche, ...locationGroups(appliedLocation, cities)]}
        groupsForDraft={(draft) => [
          niche,
          ...locationGroups(
            { state: draft.state ?? ALL_STATES, city: draft.city ?? ALL_CITIES },
            cities,
          ),
        ]}
        onDraftChange={(draft) => setDraftState(draft.state ?? ALL_STATES)}
        onApply={({ groups }) =>
          update({
            niche: groups.niche === ALL_OPTION ? undefined : groups.niche,
            ...locationOf({ state: groups.state, city: groups.city }, cities ?? []),
          })
        }
      />
      <SortMenu
        value={search.sort}
        options={SORT_OPTIONS}
        onChange={(value) => {
          const sort = SUPPLIER_SORTS.find((option) => option === value);
          if (sort === undefined) {
            return;
          }
          update({ sort });
        }}
      />
    </ListToolbar>
  );
}

function hasFilters(search: SupplierSearch): boolean {
  return [search.query, search.niche, search.state, search.city].some(
    (value) => value !== undefined,
  );
}

function SupplierList({ search }: { search: SupplierSearch }) {
  const query = useQuery({ ...suppliersQueryOptions(search), placeholderData: keepPreviousData });
  const navigate = useNavigate({ from: Route.fullPath });

  if (query.isPending) {
    return <SupplierListSkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data.suppliers.length === 0) {
    return (
      <EmptyState
        icon={ShopIcon}
        title={
          hasFilters(search) ? "Nenhum fornecedor com esses filtros" : "Nenhum fornecedor ainda"
        }
        description={
          hasFilters(search)
            ? "Tente outro nicho, produto ou lugar."
            : "Ainda não há fornecedores cadastrados."
        }
        action={
          hasFilters(search) ? (
            <Button
              variant="outline"
              onClick={() => void navigate({ search: { sort: search.sort }, replace: true })}
            >
              Limpar filtros
            </Button>
          ) : undefined
        }
      />
    );
  }

  // A new set of cards (filter, order) settles in again; the same cards refreshed stay still,
  // and the old ones dim while the next set loads.
  return (
    <ul
      key={query.data.suppliers.map((supplier) => supplier.id).join()}
      aria-busy={query.isPlaceholderData}
      className={cn(
        "motion-grid grid gap-4 transition-opacity motion-reduce:transition-none sm:grid-cols-2 xl:grid-cols-3",
        query.isPlaceholderData && "opacity-60",
      )}
    >
      {query.data.suppliers.map((supplier) => (
        <li key={supplier.id}>
          <SupplierCard supplier={supplier} />
        </li>
      ))}
    </ul>
  );
}

type SupplierWithReputation = Awaited<ReturnType<typeof listSuppliers>>["suppliers"][number];

function SupplierCard({ supplier }: { supplier: SupplierWithReputation }) {
  return (
    <Card className="surface-interactive h-full has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring">
      <CardHeader className="flex flex-row items-start gap-3 space-y-0">
        <SupplierLogo name={supplier.name} logoUrl={supplier.logoUrl} />
        <div className="min-w-0 space-y-1">
          <CardTitle className="truncate text-base">
            <Link
              to="/fornecedores/$supplierId"
              params={{ supplierId: supplier.id }}
              className="after:absolute after:inset-0 focus-visible:outline-none"
            >
              {supplier.name}
            </Link>
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            {supplier.city} - {supplier.state}
          </p>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="line-clamp-2 text-sm text-muted-foreground">{supplier.description}</p>
        {/* Pinned to the bottom so reputation, niche and count line up across a row. */}
        <div className="mt-auto space-y-3">
          <ReputationSummary reputation={supplier.reputation} />
          <div className="flex items-center justify-between">
            <Badge variant="secondary">{supplier.niche}</Badge>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Icon icon={LayersIcon} className="size-3.5" aria-hidden="true" />
              {supplier.productCount} {supplier.productCount === 1 ? "produto" : "produtos"}
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/** The cards in their own shape while the list loads: logo and name, text, level, niche. */
function SupplierListSkeleton() {
  return (
    <output
      className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
      aria-busy="true"
      aria-label="Carregando fornecedores"
    >
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="surface-card flex flex-col gap-6 rounded-3xl bg-card p-6">
          <div className="flex items-start gap-3">
            <Skeleton className="size-11 shrink-0 rounded-lg" />
            <div className="w-full space-y-2 pt-0.5">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3.5 w-1/3" />
            </div>
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3.5 w-4/5" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-1.5 w-full rounded-full" />
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3.5 w-20" />
            </div>
            <div className="flex items-center justify-between">
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-3.5 w-16" />
            </div>
          </div>
        </div>
      ))}
    </output>
  );
}
