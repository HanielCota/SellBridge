import { ArrowRightIcon } from "@/components/icons/solar";
import {
  FINANCIAL_PERIOD_PRESETS,
  financialSearchSchema,
  type FinancialSearch,
} from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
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
        <Icon icon={ArrowRightIcon} aria-hidden="true" />
      </Link>
    </Button>
  );
}

function ReportLink() {
  return (
    <Button asChild variant="ghost" size="sm">
      <Link to="/financeiro/relatorio">
        Ver relatório do mês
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
    </div>
  );
}
