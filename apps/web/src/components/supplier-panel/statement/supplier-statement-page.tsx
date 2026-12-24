import { BillIcon } from "@/components/icons/solar";
import { ESCROW_RELEASE_DELAY_IN_DAYS } from "@sellbridge/shared/escrow-release";
import { reportPeriodLabel, type ReportPeriod } from "@sellbridge/shared/report-period";
import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { PeriodControls } from "@/components/report-kit/period-controls";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  supplierStatementLinesQueryOptions,
  supplierStatementTotalsQueryOptions,
} from "@/features/supplier-panel/statement/supplier-statement.queries";
import { errorMessage } from "@/lib/errors";
import { PanelNotice } from "../panel-notice";
import { StatementLines } from "./statement-lines";
import { StatementReceivables } from "./statement-receivables";
import { StatementSummary } from "./statement-summary";

interface SupplierStatementPageProps {
  supplierId: string;
  search: ReportPeriodSearch;
  period: ReportPeriod;
  onPeriodChange: (search: ReportPeriodSearch) => void;
}

/** "Novembro de 2026" inside a sentence reads "novembro de 2026". */
function lowerFirst(text: string): string {
  return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

/** The summary card in its own shape: the total and its two boxes, then how it is made. */
function SummarySkeleton() {
  return (
    <output
      aria-label="Carregando o resumo"
      className="surface-card grid gap-6 rounded-3xl bg-card p-5 sm:p-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-10"
    >
      <div className="space-y-5">
        <div className="space-y-2">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-10 w-44" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-20 rounded-2xl" />
          <Skeleton className="h-20 rounded-2xl" />
        </div>
      </div>
      <div className="space-y-4 lg:pl-10">
        <Skeleton className="h-4 w-44" />
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="flex justify-between">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </div>
    </output>
  );
}

/** The paid orders in their own shape: what sold and the order, then the four amounts. */
function StatementSkeleton() {
  return (
    <output className="block space-y-3" aria-busy="true" aria-label="Carregando o extrato">
      {Array.from({ length: 3 }, (_, index) => (
        <div
          key={index}
          className="surface-card grid gap-4 rounded-2xl bg-card p-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)] lg:items-center lg:gap-8"
        >
          <div className="space-y-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3.5 w-64 max-w-full" />
            <Skeleton className="h-6 w-36 rounded-full" />
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {Array.from({ length: 4 }, (__, amount) => (
              <div key={amount} className="space-y-1.5">
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="h-5 w-16" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </output>
  );
}

function TotalsSection(props: SupplierStatementPageProps) {
  const query = useQuery(supplierStatementTotalsQueryOptions(props.supplierId, props.search));
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data === undefined) {
    return <SummarySkeleton />;
  }
  // An empty period shows only the empty state below: a box of zeros says nothing.
  if (query.data.orders === 0 && query.data.returnedOrders === 0) {
    return null;
  }
  return (
    <div className="motion-rise">
      <StatementSummary totals={query.data} />
    </div>
  );
}

function LinesSection(props: SupplierStatementPageProps) {
  const query = useInfiniteQuery(
    supplierStatementLinesQueryOptions(props.supplierId, props.search),
  );
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data === undefined) {
    return <StatementSkeleton />;
  }
  const lines = query.data.pages.flatMap((page) => page.lines);
  if (lines.length === 0) {
    return (
      <div className="motion-rise">
        <EmptyState
          icon={BillIcon}
          title={`Nenhum pedido pago em ${lowerFirst(reportPeriodLabel(props.period))}`}
          description="Quando um revendedor pagar um pedido seu, ele aparece aqui."
        />
      </div>
    );
  }
  const estimated = lines.some((line) => line.asaasFeeEstimated);
  return (
    <div className="space-y-3">
      <StatementLines lines={lines} />
      {estimated ? (
        <p className="text-xs text-muted-foreground">
          “cerca de”: o Asaas ainda não informou a tarifa desse pedido, então mostramos a tarifa
          padrão dele. Quando ele informar, aparece o valor exato.
        </p>
      ) : null}
      {query.hasNextPage ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Carregando…" : "Mostrar mais pedidos"}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The supplier's statement: every order a reseller paid through SellBridge in the period, what
 * SellBridge and Asaas keep, what is left for the supplier and when the money is released.
 */
export function SupplierStatementPage(props: SupplierStatementPageProps) {
  return (
    <div className="space-y-8">
      <PageHeader
        title="Extrato"
        description={`Os pedidos que os revendedores pagaram a você e quanto fica para você. O dinheiro é liberado ${ESCROW_RELEASE_DELAY_IN_DAYS} dias depois da entrega.`}
      />
      <PanelNotice />
      <StatementReceivables supplierId={props.supplierId} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <PeriodControls period={props.period} onChange={props.onPeriodChange} />
      </div>
      <TotalsSection {...props} />
      <LinesSection {...props} />
    </div>
  );
}
