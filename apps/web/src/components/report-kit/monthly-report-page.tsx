import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import { reportPeriodLabel, type ReportPeriod } from "@sellbridge/shared/report-period";
import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import type { LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { BackLink } from "@/components/layout/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import type { ServedReport } from "@/features/report-kit/report-model";
import { cn } from "@/lib/utils";
import { DownloadMenu, type DownloadOption } from "./download-menu";
import { IndicatorTable } from "./indicator-table";
import { PeriodControls } from "./period-controls";
import { AttentionChart } from "./bar-charts";
import { ReportCard } from "./report-card";
import { arrangeCharts, type ChartRow } from "@/features/report-kit/chart-layout";
import { reportRunningLabel } from "@/features/report-kit/period-progress";
import type { ReportChart } from "@/features/report-kit/report-model";
import { ChartCard, chartTitle } from "./report-charts";
import { ReportHeadlines } from "./report-headlines";
import { ReportCases, ReportFooter, ReportRules } from "./report-sections";

const longDateFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const timeFormatter = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: BRAZIL_TIME_ZONE,
});

function longDate(iso: string): string {
  return longDateFormatter.format(new Date(`${iso}T12:00:00.000Z`));
}

/** "Mês fechado", "Parcial" or, for a picked range, "12 dias". */
export function reportStatusLabel(period: ReportPeriod): string {
  if (period.kind === "range") {
    return `${period.days} ${period.days === 1 ? "dia" : "dias"}`;
  }
  return period.status === "closed" ? "Mês fechado" : "Parcial";
}

/** "1 de outubro de 2026 a 31 de outubro de 2026 · horário de Brasília". */
export function reportRangeLine(period: ReportPeriod): string {
  return `${longDate(period.fromDate)} a ${longDate(period.toDate)} · horário de Brasília`;
}

function StatusTag({ period }: { period: ReportPeriod }) {
  const label = reportStatusLabel(period);
  return (
    <span
      className={cn(
        "rounded-full px-2.5 py-1 text-xs font-medium",
        period.status === "closed"
          ? "bg-brand/15 text-brand-text"
          : "bg-muted text-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}

export interface ReportQueryState {
  data: ServedReport | undefined;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  isPlaceholderData: boolean;
  refetch: () => unknown;
  errorMessage: string;
}

interface MonthlyReportPageProps {
  title: string;
  /** What the report is for, under the title, as on the other tabs of its section. */
  description?: string;
  /** Left out where the report is a tab of its own section, reached from the sidebar. */
  back?: { to: NonNullable<LinkProps["to"]>; label: string };
  period: ReportPeriod;
  onPeriodChange: (search: ReportPeriodSearch) => void;
  query: ReportQueryState;
  /** The spreadsheets of this profile; the PDF of the page is added by the page itself. */
  spreadsheets: readonly DownloadOption[];
  generatedBy: string;
  /** The team block (admin); rendered between the cases and the rules. */
  team?: ReactNode;
  teamNames?: { checked: boolean; onChange: (checked: boolean) => void } | undefined;
  /** False where the page title already carries the period's status (the team console). */
  showStatus?: boolean | undefined;
  /** An account notice for the whole page, shown right under the header, never above the title. */
  notice?: ReactNode;
  /** A profile's own button on the indicators card, next to the table it changes ("Metas"). */
  indicatorActions?: ReactNode;
}

/** A chart card in its shape: title, note and the plot area. */
function ChartCardSkeleton({ plotClassName }: { plotClassName: string }) {
  return (
    <div className="surface-card space-y-4 rounded-3xl bg-card p-5">
      <div className="space-y-1.5">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-3.5 w-64 max-w-full" />
      </div>
      <Skeleton className={plotClassName} />
    </div>
  );
}

/** The report in its own shape while it loads: the figures, then the lead chart pair. */
function ReportSkeleton() {
  return (
    <output className="block space-y-8" aria-busy="true" aria-label="Carregando o relatório">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="surface-card space-y-2 rounded-3xl bg-card p-5">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-3.5 w-24" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <ChartCardSkeleton plotClassName="h-56 rounded-2xl" />
        <ChartCardSkeleton plotClassName="h-56 rounded-2xl" />
      </div>
    </output>
  );
}

function EmptyReport({ noun, periodLabel }: { noun: string; periodLabel: string }) {
  return (
    <div className="surface-card rounded-3xl bg-card px-6 py-12 text-center">
      <p className="text-subhead font-semibold">
        Nenhum {noun} em {periodLabel}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">Escolha outro mês ou um período maior.</p>
    </div>
  );
}

/** A main chart on the wider side and its companion beside it; `columns` sets the split. */
function ChartPair({
  row,
  columns,
  showValues,
}: {
  row: ChartRow | null;
  columns: string;
  showValues: boolean;
}) {
  if (row === null) {
    return null;
  }
  if (row.side === null) {
    return <ChartCard chart={row.main} showValues={showValues} />;
  }
  return (
    <div className={cn("grid gap-4 print:block", columns)}>
      <ChartCard chart={row.main} showValues={showValues} />
      <ChartCard chart={row.side} showValues={showValues} />
    </div>
  );
}

function PairedCharts({
  charts,
  showValues,
}: {
  charts: readonly ReportChart[];
  showValues: boolean;
}) {
  if (charts.length === 0) {
    return null;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2">
      {charts.map((chart) => (
        <ChartCard key={chartTitle(chart)} chart={chart} showValues={showValues} />
      ))}
    </div>
  );
}

function ReportBody({
  served,
  period,
  showValues,
  team,
  indicatorActions,
  casesHref,
}: {
  served: ServedReport;
  period: ReportPeriod;
  showValues: boolean;
  team: ReactNode;
  indicatorActions: ReactNode;
  casesHref: string | null;
}) {
  const { report } = served;
  const layout = arrangeCharts(report.charts);
  const running = reportRunningLabel(period, served.generatedAt);
  return (
    <>
      <ReportHeadlines rows={report.headlines} running={running} />
      <ChartPair
        row={layout.lead}
        columns="lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
        showValues={showValues}
      />
      {layout.calendar === null ? null : (
        <ChartCard chart={layout.calendar} showValues={showValues} />
      )}
      <ReportCases tabs={report.cases} moreHref={casesHref} />
      <ChartPair row={layout.companion} columns="lg:grid-cols-2" showValues={showValues} />
      {layout.wide.map((chart) => (
        <ChartCard key={chartTitle(chart)} chart={chart} showValues={showValues} />
      ))}
      <PairedCharts charts={layout.paired} showValues={showValues} />
      {report.attention ? (
        <ReportCard
          title={report.attention.title}
          note="A base de cada problema está embaixo do nome."
        >
          <AttentionChart items={report.attention.items} />
        </ReportCard>
      ) : null}
      {team}
      <IndicatorTable rows={report.indicators} actions={indicatorActions} running={running} />
      <ReportRules rules={report.rules} />
    </>
  );
}

type ReportControlsProps = Pick<
  MonthlyReportPageProps,
  "period" | "onPeriodChange" | "spreadsheets" | "teamNames" | "showStatus"
>;

/** The month stepper, the period picker and "Baixar" (the page as PDF plus the spreadsheets). */
export function MonthlyReportControls(props: ReportControlsProps) {
  const pdf: DownloadOption = {
    kind: "pdf",
    label: "Relatório em PDF",
    description: "Esta página pronta para imprimir ou salvar",
    onSelect: () => window.print(),
  };
  return (
    <>
      <PeriodControls
        period={props.period}
        onChange={props.onPeriodChange}
        showStatus={props.showStatus}
      />
      <DownloadMenu
        periodLabel={reportPeriodLabel(props.period)}
        options={[pdf, ...props.spreadsheets]}
        teamNames={props.teamNames}
      />
    </>
  );
}

/** Back link (when any), title with its status, the period line, the period controls and "Baixar". */
function ReportHeader(props: MonthlyReportPageProps) {
  const { period } = props;
  return (
    <header className="space-y-3">
      {props.back === undefined ? null : <BackLink to={props.back.to} label={props.back.label} />}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="page-title">{props.title}</h1>
            <StatusTag period={period} />
          </div>
          {props.description === undefined ? null : (
            <p className="page-description max-w-2xl">{props.description}</p>
          )}
          <p className="text-sm text-muted-foreground tabular-nums">{reportRangeLine(period)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MonthlyReportControls {...props} />
        </div>
      </div>
      {props.notice ?? null}
    </header>
  );
}

type ReportContentProps = Pick<
  MonthlyReportPageProps,
  "period" | "query" | "team" | "generatedBy" | "showStatus" | "indicatorActions"
> & {
  spreadsheets?: readonly DownloadOption[];
  /** A page with its own arrangement of the report (the team console) draws the body itself. */
  body?: ReactNode;
};

/** The first spreadsheet that can be downloaded by link: it lists every case of the period. */
function spreadsheetHref(options: readonly DownloadOption[]): string | null {
  for (const option of options) {
    if (option.kind === "spreadsheet" && "href" in option) {
      return option.href;
    }
  }
  return null;
}

/**
 * Everything under the header: the partial-period note, then the indicators, the charts, the
 * cases, the team block and the rules, and the footer with who generated it. A page that draws
 * its own header (the team console) renders this under it.
 */
export function MonthlyReportContent(props: ReportContentProps) {
  const { period, query } = props;
  const periodLabel = reportPeriodLabel(period);
  return (
    <>
      {period.status === "partial" && query.data && props.showStatus !== false ? (
        <p className="-mt-5 flex items-center gap-2 text-footnote text-muted-foreground">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-brand" />
          Período em andamento: números até hoje às{" "}
          {timeFormatter.format(new Date(query.data.generatedAt))}
          {period.kind === "month" ? "; o mês fecha no dia 1º e aí não muda mais." : "."}
        </p>
      ) : null}
      {query.isPending ? <ReportSkeleton /> : null}
      {query.isError ? (
        <ErrorState message={query.errorMessage} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? (
        // A new period enters again and its charts draw again; the old one dims while it loads.
        <div
          key={periodLabel}
          aria-busy={query.isPlaceholderData}
          className={cn(
            "report-motion space-y-8 transition-opacity motion-reduce:transition-none",
            query.isPlaceholderData && "opacity-60",
          )}
        >
          {query.data.report.empty ? (
            <EmptyReport noun={query.data.report.itemNoun} periodLabel={periodLabel} />
          ) : props.body === undefined ? (
            <ReportBody
              served={query.data}
              period={period}
              showValues
              team={props.team}
              indicatorActions={props.indicatorActions}
              casesHref={spreadsheetHref(props.spreadsheets ?? [])}
            />
          ) : (
            props.body
          )}
          <ReportFooter
            savedAt={query.data.savedAt}
            generatedAt={query.data.generatedAt}
            generatedBy={props.generatedBy}
          />
        </div>
      ) : null}
    </>
  );
}

/** The line only paper shows: the report is for internal use. */
export function ReportPrintMark() {
  return (
    <p className="hidden border-b border-black pb-2 text-sm font-semibold print:block">
      SellBridge · uso interno
    </p>
  );
}

/**
 * The monthly report of any profile: header with the month stepper, the period picker and the
 * "Baixar" menu, then the indicators, the charts, the cases and the rules. Printing this page is
 * the PDF: paper colors, no controls, every tab listed and the rules open.
 */
export function MonthlyReportPage(props: MonthlyReportPageProps) {
  return (
    <div className="space-y-8">
      <ReportPrintMark />
      <ReportHeader {...props} />
      <MonthlyReportContent {...props} />
    </div>
  );
}
