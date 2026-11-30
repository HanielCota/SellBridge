import type {
  AgentPerformance,
  HealthMetricKey,
  SupportOrigin,
  SupportPerformanceReport,
  SupportPeriodPreset,
} from "@sellbridge/shared/support-performance";
import { STAFF_ROLE_LABELS } from "@sellbridge/shared/staff-access";
import type { SupportMetricsSearch, SupportPerformanceChart } from "@sellbridge/shared/schemas";
import type { ReactNode } from "react";
import { AdminGrid, AdminPage } from "@/components/admin-console";
import { FilterPanel, ListToolbar, type FilterGroupSpec } from "@/components/data/list-toolbar";
import { PeriodFilters } from "@/components/reports/period-filters";
import { periodCaption, tenureText } from "@/features/support/performance-format";
import { boardStory, personStory } from "@/features/support/performance-story";
import { HealthDrillDown } from "./health-drill-down";
import { HealthHero } from "./health-hero";
import { SubjectsCard, TeamCard } from "./overview-cards";
import { PersonActionsMenu } from "./person-actions-menu";
import { PersonChart } from "./performance-charts";
import { PerformanceChartCard, PersonChartCard } from "./performance-chart-card";
import { Story } from "./performance-hero";
import { PersonTiles } from "./performance-tiles";
import { NextStepsCard } from "./next-steps-card";
import { LowRatingsCard, NowCard, PersonSubjectsCard } from "./person-cards";
import { SubjectsSection } from "./subjects-table";
import { TeamTable } from "./team-table";
import { TodayHeadlines, TodayTimeline } from "./today-panel";

export type SearchPatch = Partial<SupportMetricsSearch>;

const ORIGIN_OPTIONS = [
  { value: "todos", label: "Todos" },
  { value: "revendedor", label: "Revendedores" },
  { value: "fornecedor", label: "Fornecedores" },
] as const satisfies readonly { value: SupportOrigin; label: string }[];

function originGroup(origin: SupportOrigin): FilterGroupSpec {
  return {
    key: "origem",
    label: "Quem abriu",
    options: ORIGIN_OPTIONS,
    value: origin,
    defaultValue: "todos",
  };
}

function toOrigin(value: string | undefined): SupportOrigin {
  return ORIGIN_OPTIONS.find((option) => option.value === value)?.value ?? "todos";
}

/** The reports' periods this screen offers, in the same order as the sales dashboard. */
const PERIOD_PRESETS: readonly SupportPeriodPreset[] = [
  "month",
  "today",
  "7d",
  "30d",
  "90d",
  "custom",
];

interface ViewProps {
  report: SupportPerformanceReport;
  search: SupportMetricsSearch;
  onChange: (patch: SearchPatch) => void;
}

/** The period of the whole page: the reports' segments and calendar, the same as everywhere. */
function PeriodControl({ report, search, onChange }: ViewProps) {
  return (
    <PeriodFilters
      search={search}
      presets={PERIOD_PRESETS}
      resolvedFrom={report.period.fromDate}
      resolvedTo={report.period.toDate}
      onChange={(patch) => onChange({ ...patch, pessoa: search.pessoa })}
    />
  );
}

/**
 * The page's controls, in the header: the period of the whole page, "Filtros" (who opened) and
 * "Baixar". The sections (Visão geral, Equipe, Assuntos) are entries under this page in the menu.
 */
function HeaderControls({
  report,
  search,
  onChange,
  download,
}: ViewProps & { download?: ReactNode }) {
  return (
    <>
      <PeriodControl report={report} search={search} onChange={onChange} />
      <FilterPanel
        groups={[originGroup(search.origem)]}
        onApply={({ groups }) => onChange({ origem: toOrigin(groups.origem) })}
      />
      {download}
    </>
  );
}

function scrollToTitle(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** The target whose detail is open: the one in the address, else the first. */
/** "Fora do prazo agora" lives inside the on-time card, so asking for it opens that card. */
function selectedMetric(report: SupportPerformanceReport, search: SupportMetricsSearch) {
  const key = search.metrica === "overdue_now" ? "on_time" : search.metrica;
  return report.health.metrics.find((item) => item.key === key) ?? report.health.metrics[0];
}

/** Picking a target from anywhere on the page opens its detail and brings it into view. */
function useOverviewHandlers(onChange: (patch: SearchPatch) => void) {
  return {
    onSelectMetric: (metrica: HealthMetricKey) => {
      onChange({ metrica });
      scrollToTitle("health-drill-down-title");
    },
    onShowHours: () => {
      onChange({ grafico: "horarios" });
      scrollToTitle("support-chart-title");
    },
  };
}

/**
 * The overview in bands: the day's figures first, the health with its four targets and the picked
 * target's drawer, the volume beside what needs the coordination and the team, then the subjects
 * and the day's events side by side. On narrow screens one column, by urgency.
 */
function Overview({ report, search, onChange }: ViewProps) {
  const metric = selectedMetric(report, search);
  const handlers = useOverviewHandlers(onChange);
  const today = report.today;
  return (
    <div className="flex flex-col gap-4 xl:gap-5">
      {today === null ? null : <TodayHeadlines report={report} today={today} />}
      {metric === undefined ? null : (
        <HealthHero
          report={report}
          selected={metric.key}
          onSelectMetric={(metrica) => onChange({ metrica })}
          detail={
            <HealthDrillDown
              metric={metric}
              report={report}
              lateNow={
                metric.key === "on_time"
                  ? report.health.metrics.find((item) => item.key === "overdue_now")
                  : undefined
              }
            />
          }
        />
      )}
      {/* The chart shares its row with "Precisa de você" (same height); the team sits under it. */}
      <div className="support-band support-band-rail">
        <div className="xl:col-start-1 xl:row-start-1">
          <PerformanceChartCard
            report={report}
            chart={search.grafico}
            onChartChange={(grafico: SupportPerformanceChart) => onChange({ grafico })}
          />
        </div>
        <div className="max-xl:order-first xl:col-start-2 xl:row-start-1">
          <NextStepsCard report={report} handlers={handlers} />
        </div>
        <div className="xl:col-start-2 xl:row-start-2">
          <TeamCard report={report} />
        </div>
      </div>
      <div className="support-band support-band-halves">
        <SubjectsCard report={report} />
        {today === null ? null : <TodayTimeline report={report} today={today} />}
      </div>
    </div>
  );
}

/** The header's line: the dates the page covers, then the reading of the period. */
function PeriodLine({ caption, story }: { caption: string; story: ReactNode }) {
  return (
    <>
      <span>{caption}</span> · {story}
    </>
  );
}

/** The team's screen: one header with the page's controls, then the section the menu picked. */
export function BoardView({
  report,
  search,
  onChange,
  download,
  notice,
}: ViewProps & { download?: ReactNode; notice?: ReactNode }) {
  return (
    <AdminPage
      title="Desempenho do suporte"
      description={
        <PeriodLine
          caption={periodCaption(report.period)}
          story={<Story segments={boardStory(report)} />}
        />
      }
      actions={
        <HeaderControls report={report} search={search} onChange={onChange} download={download} />
      }
    >
      {notice}
      {search.secao === "geral" ? (
        <Overview report={report} search={search} onChange={onChange} />
      ) : null}
      {search.secao === "equipe" ? <TeamTable report={report} /> : null}
      {search.secao === "assuntos" ? <SubjectsSection report={report} /> : null}
    </AdminPage>
  );
}

const BUCKET_WORDS = { hour: "hora", day: "dia", week: "semana" } as const;

function PersonChartSection({
  report,
  agent,
}: {
  report: SupportPerformanceReport;
  agent: AgentPerformance;
}) {
  const firstName = agent.name.split(" ")[0] ?? agent.name;
  return (
    <PersonChartCard title={`Resolvidos por ${BUCKET_WORDS[report.bucket]}`}>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="size-2 rounded-full bg-chart-brand" />
          {firstName}
        </li>
        <li className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="h-0 w-3 border-t-2 border-dashed border-muted-foreground"
          />
          Média da equipe
        </li>
      </ul>
      <figure
        aria-label={`Gráfico: resolvidos por ${firstName} e média da equipe`}
        className="relative min-h-72 flex-1 overflow-hidden"
      >
        <PersonChart report={report} resolvedSeries={agent.resolvedSeries} name={firstName} />
      </figure>
    </PersonChartCard>
  );
}

/** One team member's sheet: the same recipe, every figure set against the team. */
export function PersonView({
  report,
  search,
  onChange,
  agent,
  canReassign,
}: ViewProps & { agent: AgentPerformance; canReassign: boolean }) {
  const caption = `${STAFF_ROLE_LABELS[agent.role]} · ${tenureText(agent)} · ${periodCaption(report.period)}`;
  return (
    <AdminPage
      back={{
        to: "/admin/chamados/metricas",
        label: "Equipe",
        search: { ...search, pessoa: undefined, secao: "equipe" },
      }}
      title={agent.name}
      description={<PeriodLine caption={caption} story={<Story segments={personStory(agent)} />} />}
    >
      <ListToolbar
        action={<PersonActionsMenu report={report} agent={agent} canReassign={canReassign} />}
      >
        <PeriodControl report={report} search={search} onChange={onChange} />
      </ListToolbar>
      <PersonTiles
        agent={agent}
        team={{
          resolvedPerAgent: report.overview.resolvedPerAgent,
          firstResponseMinutes: report.overview.firstResponseMinutes.current,
          rating: report.overview.rating.value,
        }}
      />
      <PersonChartSection report={report} agent={agent} />
      <AdminGrid columns={3}>
        <NowCard agent={agent} now={new Date(report.until)} />
        <PersonSubjectsCard agent={agent} />
        <LowRatingsCard agent={agent} />
      </AdminGrid>
    </AdminPage>
  );
}
