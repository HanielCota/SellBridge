import { Chart2Icon } from "@/components/icons/solar";
import {
  SUPPLIER_REPORT_DAYS,
  type SupplierReportDays,
  type SupplierSupportReport,
} from "@sellbridge/shared/supplier-support-report";
import { useQuery } from "@tanstack/react-query";
import { FilterTabs } from "@/components/data/filter-tabs";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { ReportFigures } from "@/components/supplier-support/report/report-figures";
import { SubjectsTable } from "@/components/supplier-support/report/subjects-table";
import { WaitingNowPanel } from "@/components/supplier-support/report/waiting-now-panel";
import { Skeleton } from "@/components/ui/skeleton";
import { mySupportReportQueryOptions } from "@/features/supplier-support/supplier-support.queries";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

function isQuietPeriod(report: SupplierSupportReport): boolean {
  return report.received.current === 0 && report.finished.total === 0;
}

const SKELETON_FIGURES = 5;
const SKELETON_SUBJECT_ROWS = 4;

/** The report in its own shape while it loads: what waits now, the five figures, the subjects. */
function ReportSkeleton() {
  return (
    <output aria-busy="true" aria-label="Carregando o relatório" className="block space-y-6">
      <div className="surface-card flex flex-col gap-4 rounded-3xl bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-14" />
          <Skeleton className="h-6 w-72 max-w-full" />
          <Skeleton className="h-4 w-56 max-w-full" />
        </div>
        <Skeleton className="h-10 w-40 rounded-xl" />
      </div>
      <div className="surface-card grid gap-x-6 gap-y-5 rounded-3xl bg-card p-5 sm:grid-cols-2 lg:grid-cols-5">
        {Array.from({ length: SKELETON_FIGURES }, (_, index) => (
          <div key={index} className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-7 w-12" />
            <Skeleton className="h-3.5 w-32 max-w-full" />
          </div>
        ))}
      </div>
      <div className="space-y-3">
        <Skeleton className="h-6 w-32" />
        <div className="surface-card space-y-4 rounded-3xl bg-card p-5">
          {Array.from({ length: SKELETON_SUBJECT_ROWS }, (_, index) => (
            <Skeleton key={index} className="h-5 w-full" />
          ))}
        </div>
      </div>
    </output>
  );
}

function PeriodBody({ report }: { report: SupplierSupportReport }) {
  if (isQuietPeriod(report)) {
    return (
      <EmptyState
        icon={Chart2Icon}
        title={`Nenhuma conversa nos últimos ${report.days} dias`}
        description="Quando as lojas escreverem, o relatório mostra quantas chegaram e como você respondeu."
      />
    );
  }
  return (
    <>
      <div className="motion-rise [--enter-delay:80ms]">
        <ReportFigures report={report} />
      </div>
      {/* Another period with other subjects enters again; the same rows refreshed stay still. */}
      <div
        key={report.subjects.map((row) => row.topic).join()}
        className="motion-rise motion-table-rows [--enter-delay:160ms]"
      >
        <SubjectsTable subjects={report.subjects} />
      </div>
    </>
  );
}

function ReportBody({ days }: { days: SupplierReportDays }) {
  const query = useQuery(mySupportReportQueryOptions(days));
  if (query.isPending) {
    return <ReportSkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  // While another period loads, the current one stays, dimmed, so the numbers can count over.
  return (
    <div
      aria-busy={query.isFetching}
      className={cn(
        "space-y-6 transition-opacity motion-reduce:transition-none",
        query.isPlaceholderData && "opacity-60",
      )}
    >
      <div className="motion-rise">
        <WaitingNowPanel waiting={query.data.waiting} />
      </div>
      <PeriodBody report={query.data} />
    </div>
  );
}

/** "Relatório de atendimento": how the supplier answers the stores that sell its products. */
export function SupportReportPage({
  days,
  onDaysChange,
}: {
  days: SupplierReportDays;
  onDaysChange: (days: SupplierReportDays) => void;
}) {
  return (
    <>
      <PageHeader
        title="Relatório de atendimento"
        description="Como você responde as lojas que vendem seus produtos."
        back={<BackLink to="/suporte/revendedores" label="Revendedores" />}
      />
      {/* The period is the page's only filter: it sits on the right, like every toolbar. */}
      <div className="flex justify-end">
        <FilterTabs
          legend="Período do relatório"
          value={days}
          tabs={SUPPLIER_REPORT_DAYS.map((value) => ({ value, label: `${value} dias` }))}
          onChange={onDaysChange}
        />
      </div>
      <ReportBody days={days} />
    </>
  );
}
