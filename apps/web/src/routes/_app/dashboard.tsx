import { periodSearchSchema, type PeriodSearch } from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { SectionBoundary } from "@/components/feedback/section-boundary";
import { FirstSaleCard } from "@/components/overview/first-sale-card";
import { OverviewHeader } from "@/components/overview/overview-header";
import { PeriodSwitcher } from "@/components/overview/period-switcher";
import { StoreSalesCard, TopProductsCard } from "@/components/overview/ranking-cards";
import { RevenueCard } from "@/components/overview/revenue-card";
import { SetupChecklist } from "@/components/overview/setup-checklist";
import { TodayCard } from "@/components/overview/today-card";
import { Skeleton } from "@/components/ui/skeleton";
import { teamHomeFor } from "@/features/auth/team-mode";
import { findNextStep } from "@/features/onboarding/setup-progress";
import { brazilHour, overviewGreeting, overviewStory } from "@/features/overview/overview-copy";
import { dashboardQueryOptions } from "@/features/reports/reports.queries";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/dashboard")({
  validateSearch: periodSearchSchema,
  // Agents and supervisors have no store: their start is the ticket queue.
  beforeLoad: ({ context }) => {
    const teamHome = teamHomeFor(context.session.user.role, context.session.adminMode);
    if (teamHome !== null) {
      throw redirect({ to: teamHome });
    }
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    prefetchOnServer(context.queryClient, dashboardQueryOptions(search)),
  head: () => ({ meta: [{ title: "Visão geral | SellBridge" }] }),
  component: DashboardPage,
});

type DashboardData = NonNullable<ReturnType<typeof useDashboardQuery>["data"]>;

function useDashboardQuery() {
  const search = Route.useSearch();
  return useQuery(dashboardQueryOptions(search));
}

function useGreeting(): string {
  const { session } = Route.useRouteContext();
  // Read once: the greeting does not change while the page is open.
  const [hour] = useState(() => brazilHour(new Date()));
  return overviewGreeting(session.user.name, hour);
}

function DashboardPage() {
  const query = useDashboardQuery();
  const greeting = useGreeting();
  if (query.isError) {
    return (
      <div className="space-y-6">
        <OverviewHeader greeting={greeting} story="" filters={null} />
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (query.isPending) {
    return <OverviewSkeleton />;
  }
  return (
    <div
      aria-busy={query.isPlaceholderData}
      data-dashboard
      className={cn(
        "space-y-6 transition-opacity motion-reduce:transition-none",
        query.isPlaceholderData && "opacity-60",
      )}
    >
      <OverviewContent data={query.data} greeting={greeting} />
    </div>
  );
}

function OverviewFilters({ data }: { data: DashboardData }) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  function updateSearch(patch: Partial<PeriodSearch>) {
    void navigate({
      search: (previous) => ({ ...previous, ...patch }),
      replace: true,
      resetScroll: false,
    });
  }
  return (
    <PeriodSwitcher
      search={search}
      stores={data.stores.map((store) => ({ id: store.id, name: store.name }))}
      resolvedFrom={data.period.fromDate}
      resolvedTo={data.period.toDate}
      onChange={updateSearch}
    />
  );
}

/** Before the first sale every number is zero: the page shows the way to it instead. */
function isBeforeFirstSale(data: DashboardData): boolean {
  const setupPending = findNextStep(data.onboarding) !== undefined;
  return setupPending && data.summary.orders === 0 && data.summary.cancelledOrders === 0;
}

const NEW_ACCOUNT_STORY = "Faltam poucos passos para sua loja começar a vender.";

function NewAccountOverview({ data, greeting }: { data: DashboardData; greeting: string }) {
  return (
    <>
      <OverviewHeader greeting={greeting} story={NEW_ACCOUNT_STORY} filters={null} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22.5rem]">
        <SectionBoundary section="first-sale">
          <FirstSaleCard />
        </SectionBoundary>
        <div className="grid gap-5">
          <SectionBoundary section="today">
            <TodayCard stores={data.stores} showMeiTip={false} duringSetup />
          </SectionBoundary>
          <SectionBoundary section="setup">
            <SetupChecklist progress={data.onboarding} />
          </SectionBoundary>
        </div>
      </div>
    </>
  );
}

function OverviewContent({ data, greeting }: { data: DashboardData; greeting: string }) {
  const search = Route.useSearch();
  if (isBeforeFirstSale(data)) {
    return <NewAccountOverview data={data} greeting={greeting} />;
  }
  const { summary, previous, period } = data;
  return (
    <>
      <OverviewHeader
        greeting={greeting}
        story={overviewStory({ ...period, preset: search.period }, summary, previous)}
        filters={<OverviewFilters data={data} />}
      />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22.5rem]">
        <SectionBoundary section="revenue">
          <RevenueCard
            current={summary}
            previous={previous}
            points={data.timeseries}
            previousPoints={data.previousTimeseries}
            grain={period.bucket}
            days={period.days}
          />
        </SectionBoundary>
        <div className="grid gap-5">
          <SectionBoundary section="setup">
            <SetupChecklist progress={data.onboarding} />
          </SectionBoundary>
          <SectionBoundary section="today">
            <TodayCard stores={data.stores} showMeiTip={data.onboarding.sellsAsPerson === true} />
          </SectionBoundary>
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <SectionBoundary section="top-products">
          <TopProductsCard products={data.topProducts} />
        </SectionBoundary>
        <SectionBoundary section="store-sales">
          <StoreSalesCard stores={data.byStore} />
        </SectionBoundary>
      </div>
    </>
  );
}

function OverviewSkeleton() {
  // The loaded layout's shapes, so nothing jumps when the data arrives.
  return (
    <output className="block space-y-6" aria-busy="true" aria-label="Carregando visão geral">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-2.5">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-5 w-96 max-w-full" />
        </div>
        <Skeleton className="h-11 w-80 max-w-full rounded-xl" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22.5rem]">
        <Skeleton className="h-[30rem] rounded-3xl" />
        <Skeleton className="h-72 rounded-3xl" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Skeleton className="h-80 rounded-3xl" />
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    </output>
  );
}
