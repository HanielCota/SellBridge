import { periodSearchSchema, type PeriodSearch } from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { SectionBoundary } from "@/components/feedback/section-boundary";
import { FirstSaleCard } from "@/components/overview/first-sale-card";
import { OverviewHeader } from "@/components/overview/overview-header";
import { ProductsToPublishCard } from "@/components/overview/products-to-publish-card";
import { PeriodSwitcher } from "@/components/overview/period-switcher";
import { StoreSalesCard, TopProductsCard } from "@/components/overview/ranking-cards";
import { RevenueCard } from "@/components/overview/revenue-card";
import { SetupChecklist } from "@/components/overview/setup-checklist";
import { TodayCard } from "@/components/overview/today-card";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { teamHomeFor } from "@/features/auth/team-mode";
import { findNextStep } from "@/features/onboarding/setup-progress";
import {
  brazilHour,
  isBeforeFirstSale,
  overviewGreeting,
  overviewStory,
} from "@/features/overview/overview-copy";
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

/** The overview opens on the last 30 days; the first-sale page only replaces that view. */
const DEFAULT_PERIOD = "30d";

const NEW_ACCOUNT_STORY = "Faltam poucos passos para sua loja começar a vender.";

function NewAccountOverview({ data, greeting }: { data: DashboardData; greeting: string }) {
  return (
    <>
      <OverviewHeader greeting={greeting} story={NEW_ACCOUNT_STORY} filters={null} />
      <div className="overview-grid grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22.5rem]">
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
  const beforeFirstSale = isBeforeFirstSale({
    setupPending: findNextStep(data.onboarding) !== undefined,
    orders: data.summary.orders,
    cancelledOrders: data.summary.cancelledOrders,
    previousOrders: data.previous.orders,
    onDefaultPeriod: search.period === DEFAULT_PERIOD,
  });
  if (beforeFirstSale) {
    return <NewAccountOverview data={data} greeting={greeting} />;
  }
  const { summary, previous, period } = data;
  const setupPending = findNextStep(data.onboarding) !== undefined;
  // While setup is pending the side column is tall, so the rankings fill the space under the
  // revenue card; once it is done "Para hoje" takes its place and the rankings split the full width.
  // Below the first row each card keeps its own height instead of stretching to the tallest one.
  const todayClassName = setupPending ? "lg:col-start-2 lg:self-start" : "flex *:flex-1";
  const rankingsClassName = setupPending
    ? "grid items-start gap-5 lg:col-start-1 lg:row-start-2 2xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]"
    : "grid items-start gap-5 lg:col-span-2 lg:grid-cols-2";
  return (
    <>
      <OverviewHeader
        greeting={greeting}
        story={overviewStory({ ...period, preset: search.period }, summary, previous)}
        filters={<OverviewFilters data={data} />}
        action={<NewListingLink />}
      />
      {/* One shared first row, so the revenue card and the first side card end at the same line. */}
      <div className="overview-grid grid gap-5 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-stretch">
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
        <SectionBoundary section="setup">
          <SetupChecklist progress={data.onboarding} />
        </SectionBoundary>
        <div className={todayClassName}>
          <SectionBoundary section="today">
            <TodayCard stores={data.stores} showMeiTip={data.onboarding.sellsAsPerson === true} />
          </SectionBoundary>
        </div>
        <OverviewRankings data={data} className={rankingsClassName} />
        <div className="empty:hidden lg:col-span-2">
          <SectionBoundary section="products-to-publish">
            <ProductsToPublishCard />
          </SectionBoundary>
        </div>
      </div>
    </>
  );
}

function OverviewRankings({ data, className }: { data: DashboardData; className: string }) {
  return (
    <div className={className}>
      <SectionBoundary section="top-products">
        <TopProductsCard products={data.topProducts} />
      </SectionBoundary>
      <SectionBoundary section="store-sales">
        <StoreSalesCard stores={data.byStore} />
      </SectionBoundary>
    </div>
  );
}

/** The page action: listings start from the catalog, as on the listings page. */
function NewListingLink() {
  return (
    <Button asChild>
      <Link to="/catalogo">
        <Icon icon={ACTION_ICONS.publish.icon} aria-hidden="true" />
        Nova publicação
      </Link>
    </Button>
  );
}

const SKELETON_CARD = "surface-card rounded-3xl bg-card";
const SKELETON_ROWS = ["a", "b", "c", "d"];

/** The revenue card: the big number, the chart and the four figures under it. */
function RevenueSkeleton() {
  return (
    <div className={cn(SKELETON_CARD, "grid gap-4 p-5 sm:p-6")}>
      <div className="space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-4 w-44" />
      </div>
      <Skeleton className="h-56 rounded-2xl" />
      <div className="grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-4">
        {SKELETON_ROWS.map((key) => (
          <div key={key} className="space-y-2">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-6 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A side or ranking card: a title, then rows with a circle and two lines. */
function ListSkeleton({ rows }: { rows: number }) {
  return (
    <div className={cn(SKELETON_CARD, "grid content-start gap-4 p-5 sm:p-6")}>
      <Skeleton className="h-5 w-32" />
      {SKELETON_ROWS.slice(0, rows).map((key) => (
        <div key={key} className="flex items-center gap-3">
          <Skeleton className="size-9 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Shown while the numbers load on the browser (the server usually sends them ready): the cards
 * in their places and shapes, so the page does not jump when the data arrives.
 */
function OverviewSkeleton() {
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
        <RevenueSkeleton />
        <ListSkeleton rows={4} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <ListSkeleton rows={4} />
        <ListSkeleton rows={2} />
      </div>
    </output>
  );
}
