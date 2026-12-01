import { ArrowRightIcon } from "@/components/icons/solar";
import {
  FINANCIAL_PERIOD_PRESETS,
  financialSearchSchema,
  type FinancialSearch,
} from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useCallback } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { Icon } from "@/components/icons/icon";
import { PageHeader } from "@/components/layout/page-header";
import { PeriodFilters } from "@/components/reports/period-filters";
import { MoneyOverview } from "@/components/financials/money-overview";
import { ProfitSummary } from "@/components/financials/profit-summary";
import { ReportPreview, StatementPreview } from "@/components/financials/tab-previews";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateRange } from "@/features/reports/dashboard-metrics";
import { opensStatement } from "@/features/reports/financial-pages";
import { financialExportUrl, financialsQueryOptions } from "@/features/reports/reports.queries";
import { errorMessage } from "@/lib/errors";
import { useSeenOnce } from "@/hooks/use-seen-once";
import { prefetchOnServer } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { useTabProfileLink } from "@/lib/tab-profile";

/**
 * "Resumo": where the money of the period went (revenue, costs, fees, profit) and its chart. The
 * order-by-order list is its own page, "Extrato" (/financeiro/extrato).
 */
export const Route = createFileRoute("/_app/financeiro")({
  validateSearch: financialSearchSchema,
  // Links from before the statement had its own page (notifications, bookmarks) still land on it.
  beforeLoad: ({ search }) => {
    if (opensStatement(search)) {
      throw redirect({ to: "/financeiro/extrato", search, replace: true });
    }
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    prefetchOnServer(context.queryClient, financialsQueryOptions(search)),
  head: () => ({ meta: [{ title: "Financeiro | SellBridge" }] }),
  component: FinancialSummaryPage,
});

function useSummaryNavigation() {
  const navigate = useNavigate({ from: Route.fullPath });
  return useCallback(
    (patch: Partial<FinancialSearch>) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
        resetScroll: false,
      }),
    [navigate],
  );
}

/** Opens the statement with the same period, store and picked day as the summary. */
function StatementLink() {
  const search = Route.useSearch();
  return (
    <Button asChild variant="ghost" size="sm">
      <Link
        to="/financeiro/extrato"
        search={{
          period: search.period,
          from: search.from,
          to: search.to,
          store: search.store,
          day: search.day,
        }}
      >
        Ver extrato
        <Icon icon={ArrowRightIcon} aria-hidden="true" className="motion-nudge-x" />
      </Link>
    </Button>
  );
}

function ReportLink() {
  return (
    <Button asChild variant="ghost" size="sm">
      <Link to="/financeiro/relatorio">
        Ver relatório do mês
        <Icon icon={ArrowRightIcon} aria-hidden="true" className="motion-nudge-x" />
      </Link>
    </Button>
  );
}

function FinancialSummaryPage() {
  return (
    <>
      <PageHeader
        title="Financeiro"
        description="O período em resumo: quanto entrou, para onde foi, o que mais vendeu e os últimos pedidos."
      />
      <FinancialSummaryContent />
    </>
  );
}

/** The period picker on top, as on the statement: it drives every card below. */
function PeriodRow({
  period,
  onChange,
}: {
  period: { fromDate: string; toDate: string; days: number };
  onChange: (patch: Partial<FinancialSearch>) => void;
}) {
  const search = Route.useSearch();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <p className="text-sm text-muted-foreground">
        {formatDateRange(period.fromDate, period.toDate)} ·{" "}
        {search.period === "month"
          ? "comparado com o mês anterior até o mesmo dia"
          : `comparado com os ${period.days} dias anteriores`}
      </p>
      <PeriodFilters
        search={search}
        presets={FINANCIAL_PERIOD_PRESETS}
        resolvedFrom={period.fromDate}
        resolvedTo={period.toDate}
        // Another period has other days: a picked one would not carry over meaningfully.
        onChange={(patch) => onChange({ ...patch, day: undefined })}
      />
    </div>
  );
}

function FinancialSummaryContent() {
  const search = Route.useSearch();
  const withProfile = useTabProfileLink();
  const updateSearch = useSummaryNavigation();
  const query = useQuery(financialsQueryOptions(search));

  if (query.isPending) {
    return <FinancialSummarySkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }

  const { summary, periodSummary, previous, day, period } = query.data;
  // A new period enters again; the old figures dim while it loads.
  return (
    <div
      key={`${period.fromDate}|${period.toDate}`}
      aria-busy={query.isPlaceholderData}
      className={cn(
        "finance-motion space-y-4 transition-opacity motion-reduce:transition-none",
        query.isPlaceholderData && "opacity-60",
      )}
    >
      <PeriodRow period={period} onChange={updateSearch} />
      <MoneyOverview current={periodSummary} previous={previous} />
      <div className="grid gap-4 lg:grid-cols-2">
        <ReportPreview
          products={query.data.topProducts}
          summary={periodSummary}
          link={<ReportLink />}
        />
        <StatementPreview
          rows={query.data.orders.items}
          summary={periodSummary}
          link={<StatementLink />}
        />
      </div>
      <ChartReveal>
        <ProfitSummary
          summary={summary}
          pickedDay={day}
          onPickDay={(picked) => updateSearch({ day: picked ?? undefined })}
          chart={{
            points: query.data.timeseries,
            previousPoints: query.data.previousTimeseries,
            monthlyPoints: query.data.monthly,
            bucket: period.bucket,
            periodDays: period.previousOffsetDays,
            summary: periodSummary,
            previous,
            exportUrl: withProfile(financialExportUrl(search)),
          }}
        />
      </ChartReveal>
    </div>
  );
}

/** The chart draws from the left once it scrolls into view, not while it is still off screen. */
function ChartReveal({ children }: { children: ReactNode }) {
  const { ref, seen } = useSeenOnce<HTMLDivElement>();
  return (
    <div ref={ref} className={cn("chart-reveal", seen && "is-seen")}>
      {children}
    </div>
  );
}

/** The page in its own shape while it loads: period, four figures, the split, two lists, chart. */
function FinancialSummarySkeleton() {
  return (
    <output className="block space-y-4" aria-busy="true" aria-label="Carregando financeiro">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-4 w-72 max-w-full" />
        <Skeleton className="h-10 w-40 rounded-xl" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="surface-card space-y-2 rounded-3xl bg-card p-5">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-3.5 w-20" />
          </div>
        ))}
      </div>
      <div className="surface-card space-y-4 rounded-3xl bg-card p-5">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-3 w-full rounded-full" />
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex items-center justify-between gap-4 py-1">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-56 rounded-3xl" />
        <Skeleton className="h-56 rounded-3xl" />
      </div>
      <Skeleton className="h-80 rounded-3xl" />
    </output>
  );
}
