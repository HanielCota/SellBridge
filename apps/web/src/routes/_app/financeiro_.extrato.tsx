import { CloseIcon, MagniferIcon, Wallet2Icon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { OrderFinancialRow } from "@sellbridge/database/repositories";
import {
  FINANCIAL_PERIOD_PRESETS,
  FINANCIAL_SORTS,
  financialSearchSchema,
  ORDER_STAGES,
  type FinancialSearch,
  type Paginated,
} from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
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
import { PageHeader } from "@/components/layout/page-header";
import { ExportLink } from "@/components/reports/export-link";
import { PeriodFilters } from "@/components/reports/period-filters";
import { ALL_STORES, chosenStore, storeFilterGroup } from "@/components/reports/store-filter-group";
import { type DayTotal, OrderStatement } from "@/components/financials/order-statement";
import { SupplierCreditsProvider } from "@/components/financials/supplier-credit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateRange } from "@/features/reports/dashboard-metrics";
import { formatDayHeading } from "@/features/reports/financial-rows";
import { financialExportUrl, financialsQueryOptions } from "@/features/reports/reports.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { useTabProfileLink } from "@/lib/tab-profile";
import { cn } from "@/lib/utils";

/**
 * The statement: every sale, cancellation and refund of the period, order by order. The totals
 * and the chart live on "Resumo" (/financeiro); this page only lists, searches and exports.
 */
export const Route = createFileRoute("/_app/financeiro_/extrato")({
  validateSearch: financialSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    prefetchOnServer(context.queryClient, financialsQueryOptions(search)),
  head: () => ({ meta: [{ title: "Extrato | SellBridge" }] }),
  component: StatementPage,
});

function useStatementNavigation() {
  const navigate = useNavigate({ from: Route.fullPath });
  // A filter changes the list, not the page: keep the scroll where the reseller is reading.
  return useCallback(
    (patch: Partial<FinancialSearch>) =>
      void navigate({
        search: (previous) => ({ ...previous, page: 1, ...patch }),
        replace: true,
        resetScroll: false,
      }),
    [navigate],
  );
}

const SKELETON_ROWS = ["a", "b", "c", "d", "e", "f"] as const;

function StatementPage() {
  return (
    <>
      <PageHeader
        title="Extrato"
        description="Cada venda, cancelamento e reembolso do período, pedido a pedido."
      />
      <StatementContent />
    </>
  );
}

/** The statement in its own shape while it loads: title, tools, a day heading and its rows. */
function StatementSkeleton() {
  return (
    <output className="block space-y-4" aria-busy="true" aria-label="Carregando extrato">
      <Skeleton className="h-6 w-72 max-w-full" />
      <div className="flex gap-2">
        <Skeleton className="h-11 flex-1 rounded-xl" />
        <Skeleton className="h-11 w-24 rounded-xl" />
        <Skeleton className="h-11 w-24 rounded-xl" />
      </div>
      <div className="flex items-baseline justify-between px-1 pt-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-3.5 w-28" />
      </div>
      <div className="surface-card overflow-hidden rounded-3xl bg-card">
        {SKELETON_ROWS.map((key) => (
          <div key={key} className="flex items-center gap-3.5 px-5 py-3">
            <Skeleton className="size-11 shrink-0 rounded-xl" />
            <div className="w-full space-y-1.5">
              <Skeleton className="h-4 w-48 max-w-full" />
              <Skeleton className="h-3.5 w-32" />
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-3.5 w-14" />
            </div>
          </div>
        ))}
      </div>
    </output>
  );
}

function StatementContent() {
  const search = Route.useSearch();
  const updateSearch = useStatementNavigation();
  const query = useQuery(financialsQueryOptions(search));

  if (query.isPending) {
    return <StatementSkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }

  const { days, day, orders, stores, period } = query.data;
  const hasFilters = search.query !== undefined || search.stage !== undefined;
  return (
    <section aria-labelledby="extrato-heading" className="space-y-4">
      <OrderFilters day={day} stores={stores} period={period} />
      <SupplierCreditsProvider credits={query.data.supplierCredits}>
        <FinancialOrders
          orders={orders}
          hasFilters={hasFilters}
          day={day}
          // A narrowed list would not add up to the whole day, so its headings go without totals.
          dayTotals={hasFilters ? null : new Map(days.map((total) => [total.date, total]))}
          byDay={search.sort === "orderedAt"}
          showStore={stores.length > 1}
          loadingNext={query.isPlaceholderData}
          onPageChange={(page) => updateSearch({ page })}
        />
      </SupplierCreditsProvider>
    </section>
  );
}

function FinancialOrders({
  orders,
  hasFilters,
  day,
  dayTotals,
  byDay,
  showStore,
  loadingNext,
  onPageChange,
}: {
  readonly orders: Paginated<OrderFinancialRow>;
  readonly hasFilters: boolean;
  readonly day: string | null;
  readonly dayTotals: ReadonlyMap<string, DayTotal> | null;
  readonly byDay: boolean;
  readonly showStore: boolean;
  readonly loadingNext: boolean;
  readonly onPageChange: (page: number) => void;
}) {
  if (orders.items.length === 0) {
    return <FinancialEmptyState hasFilters={hasFilters} day={day} />;
  }
  // A new set of orders (page, filter, order) enters again; the same rows refreshed stay still,
  // and the old ones dim while the next set loads.
  return (
    <div
      key={`${orders.page}|${orders.items.map((row) => row.id).join()}`}
      aria-busy={loadingNext}
      className={cn(
        "space-y-4 transition-opacity motion-reduce:transition-none",
        loadingNext && "opacity-60",
      )}
    >
      <OrderStatement
        rows={orders.items}
        dayTotals={dayTotals}
        byDay={byDay}
        showStore={showStore}
        showDayHeadings={day === null}
        foldSales={!hasFilters}
        page={orders.page}
        totalPages={orders.totalPages}
      />
      <PaginationBar
        page={orders.page}
        totalPages={orders.totalPages}
        total={orders.total}
        onPageChange={onPageChange}
      />
    </div>
  );
}

const ALL_STAGES = "all";

/**
 * Where an order is in shipping is the Pedidos page's business; here only what changes the money
 * gets its own option. The other stages still work from the URL.
 */
const STAGE_OPTIONS = [
  { value: ALL_STAGES, label: "Todos" },
  { value: "issue", label: "Cancelados e devolvidos" },
] as const;

const SORT_OPTIONS = [
  { value: "orderedAt:desc", label: "Mais recentes" },
  { value: "orderedAt:asc", label: "Mais antigos" },
  { value: "profit:desc", label: "Maior lucro" },
  { value: "profit:asc", label: "Menor lucro" },
  { value: "revenue:desc", label: "Maior valor" },
] as const;

/** "profit:desc" back to the sort and direction it stands for; null for anything else. */
function parseSort(value: string): Pick<FinancialSearch, "sort" | "direction"> | null {
  const [sort, direction] = value.split(":");
  const parsedSort = FINANCIAL_SORTS.find((option) => option === sort);
  if (parsedSort === undefined || (direction !== "asc" && direction !== "desc")) {
    return null;
  }
  return { sort: parsedSort, direction };
}

/**
 * The filters of the whole page: the store (statement and chart) and the statement's stage. A
 * stage only reachable from the URL keeps working until another one is applied.
 */
function financialFilterGroups(
  search: FinancialSearch,
  stores: readonly { id: string; name: string }[],
): FilterGroupSpec[] {
  return [
    storeFilterGroup(search.store, stores),
    {
      key: "stage",
      label: "Etapa",
      options: STAGE_OPTIONS,
      value: search.stage ?? ALL_STAGES,
      defaultValue: ALL_STAGES,
    },
  ];
}

/** The list's title: the picked day with the way back to the whole period, or the period. */
interface ShownPeriod {
  fromDate: string;
  toDate: string;
}

/** The list's title with the dates it covers; a picked day gets the way back to the period. */
function StatementHeading({
  day,
  period,
  onClearDay,
}: {
  day: string | null;
  period: ShownPeriod;
  onClearDay: () => void;
}) {
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
      {/* "Hoje" depends on the clock, so server and browser may disagree right at midnight. */}
      <h2 id="extrato-heading" className="section-title" suppressHydrationWarning>
        {day ? formatDayHeading(day) : "Pedidos do período"}
      </h2>
      {day ? (
        <Button type="button" variant="secondary" size="sm" onClick={onClearDay}>
          Ver o período todo
          <Icon icon={CloseIcon} aria-hidden="true" />
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          {formatDateRange(period.fromDate, period.toDate)}
        </p>
      )}
    </div>
  );
}

type OrderFiltersProps = {
  day: string | null;
  stores: readonly { id: string; name: string }[];
  period: ShownPeriod;
};

/** The statement's title, then one row with every tool: search, period, "Filtros", "Ordenar", "Baixar". */
function OrderFilters({ day, stores, period }: OrderFiltersProps) {
  const search = Route.useSearch();
  const updateSearch = useStatementNavigation();
  const withProfile = useTabProfileLink();
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => updateSearch({ query }),
  });

  return (
    <div className="space-y-3">
      <StatementHeading
        day={day}
        period={period}
        onClearDay={() => updateSearch({ day: undefined })}
      />
      <ListToolbar
        // The export follows the filters on screen, so it sits with them.
        action={<ExportLink href={withProfile(financialExportUrl(search))} labeled />}
        search={
          <SearchInput
            label="Buscar pedido"
            placeholder="Buscar pedido"
            className="w-full"
            value={term}
            onValueChange={setTerm}
          />
        }
      >
        <PeriodFilters
          search={search}
          presets={FINANCIAL_PERIOD_PRESETS}
          resolvedFrom={period.fromDate}
          resolvedTo={period.toDate}
          // Another period has other days: a picked one would not carry over meaningfully.
          onChange={(patch) => updateSearch({ ...patch, day: undefined })}
        />
        <FilterPanel
          groups={financialFilterGroups(search, stores)}
          onApply={({ groups }) =>
            updateSearch({
              store: chosenStore(groups.store),
              stage: ORDER_STAGES.find((stage) => stage === groups.stage),
              // Another store has other days: a picked one would not carry over meaningfully.
              day: groups.store === (search.store ?? ALL_STORES) ? search.day : undefined,
            })
          }
        />
        <SortMenu
          value={`${search.sort}:${search.direction}`}
          options={SORT_OPTIONS}
          onChange={(value) => {
            const parsed = parseSort(value);
            if (parsed === null) {
              return;
            }
            updateSearch(parsed);
          }}
        />
      </ListToolbar>
    </div>
  );
}

function FinancialEmptyState({ hasFilters, day }: { hasFilters: boolean; day: string | null }) {
  if (day && !hasFilters) {
    return (
      <EmptyState
        icon={Wallet2Icon}
        title="Nenhuma venda neste dia"
        description="Escolha outro dia no gráfico do Resumo ou veja o período todo."
      />
    );
  }
  if (hasFilters) {
    return (
      <EmptyState
        icon={MagniferIcon}
        title="Nenhum pedido com esses filtros"
        description="Mude a busca, a etapa ou o período."
      />
    );
  }
  return (
    <EmptyState
      icon={Wallet2Icon}
      title="Nenhuma venda ainda"
      description="Quando suas publicações venderem, cada pedido aparece aqui com lucro, taxas e reembolsos."
      action={
        <Button asChild>
          <Link to="/publicacoes">Ver publicações</Link>
        </Button>
      }
    />
  );
}
