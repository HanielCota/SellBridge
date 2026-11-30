import { reportPeriodLabel, type ReportPeriod } from "@sellbridge/shared/report-period";
import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import type { LinkProps } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { HeaderActions } from "@/components/layout/header-actions";
import { BackLink } from "@/components/layout/page-header";
import { Hint } from "@/components/ui/hint";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { ServedReport } from "@/features/report-kit/report-model";
import { cn } from "@/lib/utils";
import { DownloadMenu, type DownloadOption } from "./download-menu";
import { IndicatorTable } from "./indicator-table";
import { PeriodControls } from "./period-controls";
import { AttentionChart } from "./bar-charts";
import { ReportCard } from "./report-card";
import { arrangeCharts, type ChartRow } from "@/features/report-kit/chart-layout";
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
  timeZone: "America/Sao_Paulo",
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
  back: { to: NonNullable<LinkProps["to"]>; label: string };
  period: ReportPeriod;
  onPeriodChange: (search: ReportPeriodSearch) => void;
  query: ReportQueryState;
  /** The spreadsheets of this profile; the PDF of the page is added by the page itself. */
  spreadsheets: readonly DownloadOption[];
  generatedBy: string;
  /** The team block (admin); rendered between the cases and the rules. */
  team?: ReactNode;
  teamNames?: { checked: boolean; onChange: (checked: boolean) => void } | undefined;
  /** An account notice for the whole page, shown right under the header, never above the title. */
  notice?: ReactNode;
  /** A profile's own button on the indicators card, next to the table it changes ("Metas"). */
  indicatorActions?: ReactNode;
}

function ReportSkeleton() {
  return (
    <output className="block space-y-4" aria-busy="true" aria-label="Carregando o relatório">
      <Skeleton className="h-72 rounded-3xl" />
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr))]">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-64 rounded-3xl" />
        ))}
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

function ValuesSwitch({
  checked,
  onCheckedChange,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  // Below 2xl the header has no room for the words: they move to the hint, so it stays one line.
  return (
    <div className="flex min-h-11 shrink-0 items-center gap-2 print:hidden">
      {/* The hint wraps a span: on the switch itself, the tooltip's data-state replaced the switch's
          and the track lost its on color. */}
      <Hint label="Valores nas barras">
        <span className="inline-flex shrink-0">
          <Switch id="report-show-values" checked={checked} onCheckedChange={onCheckedChange} />
        </span>
      </Hint>
      <Label htmlFor="report-show-values" className="max-2xl:sr-only">
        Valores nas barras
      </Label>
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
  showValues,
  onShowValuesChange,
  team,
  indicatorActions,
  casesHref,
}: {
  served: ServedReport;
  showValues: boolean;
  onShowValuesChange: (show: boolean) => void;
  team: ReactNode;
  indicatorActions: ReactNode;
  casesHref: string | null;
}) {
  const { report } = served;
  const layout = arrangeCharts(report.charts);
  return (
    <>
      <ReportHeadlines rows={report.headlines} />
      <HeaderActions>
        <ValuesSwitch checked={showValues} onCheckedChange={onShowValuesChange} />
      </HeaderActions>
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
      <IndicatorTable rows={report.indicators} actions={indicatorActions} />
      <ReportRules rules={report.rules} />
    </>
  );
}

type ReportControlsProps = Pick<
  MonthlyReportPageProps,
  "period" | "onPeriodChange" | "spreadsheets" | "teamNames"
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
      <PeriodControls period={props.period} onChange={props.onPeriodChange} />
      <DownloadMenu
        periodLabel={reportPeriodLabel(props.period)}
        options={[pdf, ...props.spreadsheets]}
        teamNames={props.teamNames}
      />
    </>
  );
}

/** Back link, title with its status, the period line, the period controls and "Baixar". */
function ReportHeader(props: MonthlyReportPageProps) {
  const { period } = props;
  return (
    <header className="space-y-3">
      <BackLink to={props.back.to} label={props.back.label} />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="page-title">{props.title}</h1>
            <StatusTag period={period} />
          </div>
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
  "period" | "query" | "team" | "generatedBy" | "indicatorActions"
> & {
  spreadsheets?: readonly DownloadOption[];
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
  const [showValues, setShowValues] = useState(true);
  const { period, query } = props;
  const periodLabel = reportPeriodLabel(period);
  return (
    <>
      {period.status === "partial" && query.data ? (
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
        <div
          aria-busy={query.isPlaceholderData}
          className={cn("space-y-8 transition-opacity", query.isPlaceholderData && "opacity-60")}
        >
          {query.data.report.empty ? (
            <EmptyReport noun={query.data.report.itemNoun} periodLabel={periodLabel} />
          ) : (
            <ReportBody
              served={query.data}
              showValues={showValues}
              onShowValuesChange={setShowValues}
              team={props.team}
              indicatorActions={props.indicatorActions}
              casesHref={spreadsheetHref(props.spreadsheets ?? [])}
            />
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
