import { resolveReportPeriod } from "@sellbridge/shared/report-period";
import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { ListToolbar } from "@/components/data/list-toolbar";
import { PageHeader } from "@/components/layout/page-header";
import { PeriodControls } from "@/components/report-kit/period-controls";
import { Skeleton } from "@/components/ui/skeleton";
import {
  supplierSalesPageQueryOptions,
  type SupplierSalesPageData,
} from "@/features/supplier-panel/sales-page/sales-page.queries";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { PlotRevealOnView } from "@/components/motion/reveal-on-view";
import { PanelNotice } from "../panel-notice";
import { SupplierDownloadMenu } from "../report/supplier-download-menu";
import { SupplierKpiTiles } from "../sales/supplier-kpi-tiles";
import { BestSellersCard, ChannelsCard, IdleCard, SoldOutCard } from "./sales-page-cards";
import { SalesOrdersChart } from "./sales-orders-chart";

interface SupplierSalesPageProps {
  supplierId: string;
  search: ReportPeriodSearch;
  onPeriodChange: (search: ReportPeriodSearch) => void;
}

const SKELETON_BARS = [40, 65, 30, 80, 55, 20, 70, 45, 90, 35, 60, 50];

/** One number tile in its own shape: the name, the figure, the change and its line. */
function TileSkeleton() {
  return (
    <div className="surface-card space-y-4 rounded-3xl bg-card p-5">
      <div className="flex items-center gap-2.5">
        <Skeleton className="size-9 rounded-full" />
        <Skeleton className="h-4 w-24" />
      </div>
      <Skeleton className="h-8 w-28" />
      <Skeleton className="h-5 w-40 rounded-md" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}

/** A list card in its own shape: the title and rows with a photo, two lines and a figure. */
function ListCardSkeleton() {
  return (
    <div className="surface-card space-y-4 rounded-3xl bg-card p-5">
      <Skeleton className="h-5 w-36" />
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="flex items-center gap-3">
          <Skeleton className="size-13 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="h-3.5 w-32" />
          </div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

function SalesSkeleton() {
  // Same shapes as the loaded page, so nothing jumps when the data arrives.
  return (
    <output className="block space-y-8" aria-busy="true" aria-label="Carregando vendas">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <TileSkeleton key={index} />
        ))}
      </div>
      <div className="surface-card space-y-4 rounded-3xl bg-card p-5">
        <div className="flex justify-between">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-4 w-36" />
        </div>
        <div className="flex h-64 items-end gap-2">
          {SKELETON_BARS.map((height, index) => (
            <Skeleton
              key={index}
              className="flex-1 rounded-t-md"
              style={{ height: `${height}%` }}
            />
          ))}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ListCardSkeleton />
        <ListCardSkeleton />
      </div>
    </output>
  );
}

/** The loaded period, so the page enters again only when another one arrives. */
function periodKey(data: SupplierSalesPageData): string {
  return `${data.series.at(0)?.date ?? ""}-${data.series.length}`;
}

/** `running`: the month is still going, compared with the same days of the previous one. */
function SalesContent({ data, running }: { data: SupplierSalesPageData; running: boolean }) {
  return (
    <>
      <SupplierKpiTiles
        summary={data.summary}
        previous={data.previous}
        points={data.series}
        previousPoints={data.previousSeries}
        bucket={data.bucket}
        offsetDays={data.previousOffsetDays}
        situation="sold"
        running={running}
        className="motion-grid motion-tile-lines grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      />
      <PlotRevealOnView>
        <SalesOrdersChart data={data} />
      </PlotRevealOnView>
      {/* Two stacked columns: each card ends at its last row and the next one follows it. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="motion-grid grid gap-4 [--enter-delay:120ms]">
          <ChannelsCard data={data} />
          <SoldOutCard data={data} />
        </div>
        <div className="motion-grid grid gap-4 [--enter-delay:160ms]">
          <BestSellersCard data={data} />
          <IdleCard data={data} />
        </div>
      </div>
    </>
  );
}

/**
 * "Vendas" of the supplier panel: what sold in a month or a range, by day and by marketplace,
 * the best sellers, and the products to restock or that stopped selling. The period is picked
 * with the report's month stepper and calendar, so both pages read the same way.
 */
export function SupplierSalesPage({ supplierId, search, onPeriodChange }: SupplierSalesPageProps) {
  // The clock of the page's first render: "today" for a partial month and the future-month cap.
  const [now] = useState(() => new Date());
  const period = useMemo(() => resolveReportPeriod(search, now), [search, now]);
  const query = useQuery(supplierSalesPageQueryOptions(supplierId, search));
  // Header, account banner, then the page's one control row: the period, then "Baixar".
  const header = (
    <>
      <PageHeader title="Vendas" />
      <PanelNotice />
      <ListToolbar>
        <PeriodControls period={period} onChange={onPeriodChange} />
        <SupplierDownloadMenu period={period} />
      </ListToolbar>
    </>
  );
  // A failed background refresh keeps the numbers already on screen.
  if (query.isError && query.data === undefined) {
    return (
      <div className="space-y-8">
        {header}
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return (
    <div className="space-y-8">
      {header}
      {query.data === undefined ? (
        <SalesSkeleton />
      ) : (
        <div
          aria-busy={query.isPlaceholderData}
          className={cn("space-y-8 transition-opacity", query.isPlaceholderData && "opacity-60")}
        >
          {/* A new period enters again once its numbers arrive; the dimmed old ones stay still. */}
          <div key={periodKey(query.data)} className="space-y-8">
            <SalesContent data={query.data} running={period.status === "partial"} />
          </div>
        </div>
      )}
    </div>
  );
}
