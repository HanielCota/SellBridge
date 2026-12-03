import type { HealthMetricKey } from "@sellbridge/shared/supplier-panel-health";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { supplierPerformanceQueryOptions } from "@/features/supplier-panel/performance/performance.queries";
import type { SupplierPerformanceData } from "@/features/supplier-panel/performance/performance-types";
import { PanelNotice } from "../panel-notice";
import { PerformanceMetricStrip } from "./performance-metric-strip";
import { PerformanceOrders } from "./performance-orders";
import { PerformanceOverview } from "./performance-overview";
import { PerformanceReviews } from "./performance-reviews";

interface SupplierPerformanceProps {
  supplierId: string;
  /** The metric to open, e.g. from a link of the home; dispatch otherwise. */
  initialMetric?: HealthMetricKey | undefined;
  /** The header's actions (the page's "Baixar"). */
  headerActions?: ReactNode;
}

function PerformanceSkeleton() {
  return (
    <output
      className="surface-card block space-y-px overflow-hidden rounded-2xl bg-border"
      aria-busy="true"
      aria-label="Carregando desempenho"
    >
      <div className="flex flex-col gap-4 bg-card px-5 py-4.5 sm:flex-row">
        <div className="flex-[2] space-y-2">
          <Skeleton className="h-5 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="flex-1 space-y-2.5">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-1.5 w-full rounded-full" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-px sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="space-y-2.5 bg-card px-5 py-4">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-7 w-14" />
            <Skeleton className="h-3.5 w-36 max-w-full" />
          </div>
        ))}
      </div>
      <div className="space-y-3 bg-card px-5 py-4">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
        {Array.from({ length: 3 }, (_, index) => (
          <Skeleton key={index} className="h-11 rounded-xl" />
        ))}
      </div>
    </output>
  );
}

function PerformanceCard({
  supplierId,
  data,
  initialMetric,
}: {
  supplierId: string;
  data: SupplierPerformanceData;
  initialMetric: HealthMetricKey;
}) {
  const [selected, setSelected] = useState<HealthMetricKey>(initialMetric);
  const metric = data.health.metrics.find((candidate) => candidate.key === selected);
  return (
    <section
      aria-label="Seu desempenho"
      className="surface-card overflow-hidden rounded-2xl bg-card pb-1.5"
    >
      <PerformanceOverview health={data.health} reputation={data.reputation} />
      <PerformanceMetricStrip
        metrics={data.health.metrics}
        selected={selected}
        onSelect={setSelected}
      />
      {metric === undefined ? null : (
        <PerformanceOrders
          // A new metric enters again: its figures and orders slide in fresh.
          key={metric.key}
          supplierId={supplierId}
          metric={metric}
          facts={data.facts[metric.key]}
          deadlines={data.deadlines}
        />
      )}
      <PerformanceReviews reviews={data.reviews} />
    </section>
  );
}

/**
 * Body of the "Desempenho" page in the supplier home's language: one card with the account's
 * color and public score on top, a strip of the five metrics, the orders behind the chosen one
 * and the reviews in numbers, so no figure is a mystery.
 */
export function SupplierPerformance({
  supplierId,
  initialMetric,
  headerActions,
}: SupplierPerformanceProps) {
  const header = (
    <>
      <PageHeader title="Desempenho" actions={headerActions} />
      <PanelNotice />
    </>
  );
  const query = useQuery(supplierPerformanceQueryOptions(supplierId));
  // A failed background refresh keeps the numbers already on screen.
  if (query.isError && query.data === undefined) {
    return (
      <div className="space-y-8">
        {header}
        <ErrorState
          message="Não foi possível carregar o desempenho."
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }
  return (
    <div className="space-y-8">
      {header}
      {query.data === undefined ? (
        <PerformanceSkeleton />
      ) : (
        // motion-grid: the card settles in and the public score's segment fills once it has.
        <div className="motion-grid">
          <PerformanceCard
            supplierId={supplierId}
            data={query.data}
            initialMetric={initialMetric ?? "dispatch_on_time"}
          />
        </div>
      )}
    </div>
  );
}
