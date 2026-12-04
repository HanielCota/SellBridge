import type { ReportPeriod } from "@sellbridge/shared/report-period";
import { AltArrowDownIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { ReactNode } from "react";
import { IndicatorTable } from "@/components/report-kit/indicator-table";
import { HeatmapChart, RatingChart } from "@/components/report-kit/rating-heatmap-charts";
import { ReportTeam } from "@/components/report-kit/report-team";
import { CREDIT_RULE } from "@/features/admin-report/admin-report-rules";
import { ReportCard } from "@/components/report-kit/report-card";
import { ReportHeadlines } from "@/components/report-kit/report-headlines";
import { reportRunningLabel } from "@/features/report-kit/period-progress";
import { ReportCases, ReportRules } from "@/components/report-kit/report-sections";
import {
  bucketColumns,
  heatmapPeak,
  monthColumns,
  responseSentence,
} from "@/features/admin-report/admin-report-view";
import type { ReportChart, ServedReport } from "@/features/report-kit/report-model";
import { formatPercent } from "@/lib/percent";
import { ReportColumns } from "./report-columns";
import { TopicBarsCard } from "./topic-bars-card";

type ChartOf<Kind extends ReportChart["kind"]> = Extract<ReportChart, { kind: Kind }>;

function chartOf<Kind extends ReportChart["kind"]>(
  charts: readonly ReportChart[],
  kind: Kind,
): ChartOf<Kind> | null {
  return charts.find((chart): chart is ChartOf<Kind> => chart.kind === kind) ?? null;
}

const count = new Intl.NumberFormat("pt-BR");

function MonthCard({ chart }: { chart: ChartOf<"trend"> }) {
  const target =
    chart.target === null
      ? undefined
      : { value: chart.target.value, label: `meta ${formatPercent(chart.target.value)}` };
  return (
    <ReportCard title={chart.title} note={chart.note}>
      <ReportColumns
        chart={monthColumns(chart.points)}
        format={(value) => formatPercent(value)}
        target={target}
        label="Respondidos no prazo em cada mês"
      />
      <p className="flex items-center gap-2 text-footnote text-muted-foreground">
        <span aria-hidden="true" className="report-hatch inline-block size-3 rounded-sm" />
        Listrado: mês sem chamados.
      </p>
    </ReportCard>
  );
}

function ResponseCard({ chart }: { chart: ChartOf<"histogram"> }) {
  const sentence = responseSentence(chart.median, chart.percentile90);
  return (
    <ReportCard title={chart.title} note={sentence === null ? chart.note : null}>
      {sentence === null ? null : <p className="-mt-2 text-sm">{sentence}</p>}
      <ReportColumns
        chart={bucketColumns(chart.buckets)}
        format={(value) => count.format(value)}
        label="Chamados por tempo até a primeira resposta"
      />
    </ReportCard>
  );
}

function ArrivalCard({ chart }: { chart: ChartOf<"heatmap"> }) {
  const peak = heatmapPeak(chart.heatmap);
  return (
    <ReportCard title={chart.heatmap.title} note={chart.note} className="self-start">
      <HeatmapChart heatmap={chart.heatmap} tone="gray" />
      {peak === null ? null : <p className="mt-3 text-footnote text-muted-foreground">{peak}</p>}
    </ReportCard>
  );
}

function Pair({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 lg:grid-cols-2 print:grid-cols-2">{children}</div>;
}

/** "Todos os números": closed on screen, for whoever wants to check; whole on paper. */
function AllNumbers({ served, running }: { served: ServedReport; running: string | null }) {
  return (
    <>
      <div className="hidden print:block">
        <IndicatorTable rows={served.report.indicators} running={running} />
      </div>
      <details className="group surface-card rounded-3xl bg-card px-5 print:hidden">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between text-subhead font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          Todos os números do período
          <Icon
            icon={AltArrowDownIcon}
            aria-hidden="true"
            className="size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="pb-5">
          <p className="mb-3 text-footnote text-muted-foreground">
            A mesma lista da planilha, para quem quiser conferir.
          </p>
          <IndicatorTable rows={served.report.indicators} nested running={running} />
        </div>
      </details>
    </>
  );
}

/**
 * The support report in the order the coordination reads it: the five cards, topics and the
 * month, response times and ratings, when tickets arrive beside the cases to look at, the team,
 * and the full list folded away.
 */
export function AdminReportBody({
  served,
  period,
  casesHref,
}: {
  served: ServedReport;
  period: ReportPeriod;
  casesHref: string | null;
}) {
  const { report } = served;
  const running = reportRunningLabel(period, served.generatedAt);
  const topics = chartOf(report.charts, "grouped_bars");
  const month = chartOf(report.charts, "trend");
  const response = chartOf(report.charts, "histogram");
  const rating = chartOf(report.charts, "rating");
  const arrival = chartOf(report.charts, "heatmap");
  return (
    <>
      <ReportHeadlines rows={report.headlines} running={running} />
      <Pair>
        {topics === null ? null : <TopicBarsCard chart={topics} />}
        {month === null ? null : <MonthCard chart={month} />}
      </Pair>
      <Pair>
        {response === null ? null : <ResponseCard chart={response} />}
        {rating === null ? null : (
          <ReportCard title={rating.title} note={rating.note}>
            <RatingChart average={rating.average} counts={rating.counts} />
          </ReportCard>
        )}
      </Pair>
      <Pair>
        {arrival === null ? null : <ArrivalCard chart={arrival} />}
        <ReportCases
          tabs={report.cases}
          moreHref={casesHref}
          note="Os chamados que pedem uma ação neste período."
          linkLabel="Ver chamado"
        />
      </Pair>
      {report.team === null ? null : <ReportTeam rows={report.team} creditRule={CREDIT_RULE} />}
      <AllNumbers served={served} running={running} />
      <ReportRules rules={report.rules} />
    </>
  );
}
