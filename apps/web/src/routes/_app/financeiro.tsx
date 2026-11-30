import { ArrowRightIcon } from "@/components/icons/solar";
import { financialSearchSchema, type FinancialSearch } from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { Icon } from "@/components/icons/icon";
import { PageHeader } from "@/components/layout/page-header";
import { PeriodFilters } from "@/components/reports/period-filters";
import { MoneyOverview } from "@/components/financials/money-overview";
import { ProfitSummary } from "@/components/financials/profit-summary";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateRange } from "@/features/reports/dashboard-metrics";
import { opensStatement } from "@/features/reports/financial-pages";
import { financialExportUrl, financialsQueryOptions } from "@/features/reports/reports.queries";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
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
    <Button asChild variant="outline">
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
        <Icon icon={ArrowRightIcon} aria-hidden="true" />
      </Link>
    </Button>
  );
}

function FinancialSummaryPage() {
  return (
    <>
      <PageHeader
        title="Financeiro"
        description="Para onde foi o dinheiro do período: receita, custos, taxas e lucro."
      />
      <FinancialSummaryContent />
    </>
  );
}

function FinancialSummaryContent() {
  const search = Route.useSearch();
  const withProfile = useTabProfileLink();
  const updateSearch = useSummaryNavigation();
  const query = useQuery(financialsQueryOptions(search));

  if (query.isPending) {
    return (
      <output className="block" aria-busy="true" aria-label="Carregando financeiro">
        <Skeleton className="h-[26rem] rounded-3xl" />
      </output>
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }

  const { summary, periodSummary, previous, day, period } = query.data;
  return (
    <div className="space-y-4">
      <MoneyOverview current={periodSummary} previous={previous} />
      <ProfitSummary
        summary={summary}
        pickedDay={day}
        onPickDay={(picked) => updateSearch({ day: picked ?? undefined })}
        chart={{
          points: query.data.timeseries,
          previousPoints: query.data.previousTimeseries,
          monthlyPoints: query.data.monthly,
          bucket: period.bucket,
          periodDays: period.days,
          summary: periodSummary,
          previous,
          exportUrl: withProfile(financialExportUrl(search)),
          action: <StatementLink />,
          filters: (
            // The dates sit beside the period button that picks them.
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <PeriodFilters
                search={search}
                resolvedFrom={period.fromDate}
                resolvedTo={period.toDate}
                // Another period has other days: a picked one would not carry over meaningfully.
                onChange={(patch) => updateSearch({ ...patch, day: undefined })}
              />
              <p className="text-sm text-muted-foreground">
                {formatDateRange(period.fromDate, period.toDate)} · comparado com os {period.days}{" "}
                dias anteriores
              </p>
            </div>
          ),
        }}
      />
    </div>
  );
}
