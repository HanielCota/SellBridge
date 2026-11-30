import {
  NO_REOPEN_NEEDS_SUPPORT_GAP,
  ON_TIME_NEEDS_SUPPORT_BELOW,
  type AgentPerformance,
  type AgentStanding,
  type HealthMetricKey,
  type SupportPerformanceReport,
} from "@sellbridge/shared/support-performance";
import type { ReportMetricRow } from "@/features/report-kit/report-model";
import { formatPercent } from "@/lib/percent";
import { formatMinutes } from "./performance-format";

/*
 * The team tab in plain words: the team's five figures as report cards, who resolved the most,
 * what is with each person right now, and one sentence on why each person got their word.
 */

const count = new Intl.NumberFormat("pt-BR");
const oneDecimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

function targetOf(report: SupportPerformanceReport, key: HealthMetricKey) {
  return report.health.metrics.find((metric) => metric.key === key) ?? null;
}

function metricRow(input: {
  label: string;
  value: number | null;
  previous: number | null;
  format: ReportMetricRow["countFormat"];
  sense: ReportMetricRow["sense"];
  target?: number | null;
  base?: string | null;
}): ReportMetricRow {
  return {
    kind: "metric",
    label: input.label,
    base: input.base ?? null,
    count: input.value,
    countFormat: input.format,
    rate: null,
    rateFormat: input.format,
    previous: input.previous,
    target:
      input.target === undefined || input.target === null
        ? null
        : { value: input.target, kind: "min" },
    sense: input.sense,
    indent: false,
  };
}

/** The team's five figures, each against the previous period and, when it has one, its target. */
export function teamHeadlineRows(report: SupportPerformanceReport): ReportMetricRow[] {
  const { overview } = report;
  const onTime = targetOf(report, "on_time");
  const noReopen = targetOf(report, "no_reopen");
  const rating = targetOf(report, "rating");
  return [
    metricRow({
      label: "Resolvidos",
      value: overview.resolved.current,
      previous: overview.resolved.previous,
      format: "count",
      sense: "higher_is_better",
    }),
    metricRow({
      label: "1ª resposta (normal)",
      value: overview.firstResponseMinutes.current,
      previous: overview.firstResponseMinutes.previous,
      format: "minutes",
      sense: "lower_is_better",
    }),
    metricRow({
      label: "Respondidos no prazo",
      value: overview.onTime.value,
      previous: onTime?.previous ?? null,
      format: "rate",
      sense: "higher_is_better",
      target: onTime?.target ?? null,
    }),
    metricRow({
      label: "Resolvidos que não voltaram",
      value: overview.noReopen.value,
      previous: overview.previousNoReopen.value,
      format: "rate",
      sense: "higher_is_better",
      target: noReopen?.target ?? null,
    }),
    metricRow({
      label: "Nota dos clientes",
      value: overview.rating.value,
      previous: overview.previousRating.value,
      format: "rating",
      sense: "higher_is_better",
      target: rating?.target ?? null,
      base: `${count.format(overview.rating.sample)} ${overview.rating.sample === 1 ? "nota" : "notas"}`,
    }),
  ];
}

export interface ResolvedBar {
  id: string;
  name: string;
  resolved: number;
  /** Width of the bar, 0–1 of the longest. */
  share: number;
}

export interface ResolvedRanking {
  bars: ResolvedBar[];
  /** Where the team average sits on the same scale; null without anyone resolving. */
  averageShare: number | null;
  /** People who resolved nothing, named under the chart instead of drawing empty bars. */
  idleNames: string[];
}

/** Who resolved the most, longest bar first, with the team average on the same scale. */
export function resolvedRanking(
  team: readonly AgentPerformance[],
  resolvedPerAgent: number | null,
): ResolvedRanking {
  const working = team.filter((agent) => (agent.resolved.current ?? 0) > 0);
  const idleNames = team
    .filter((agent) => (agent.resolved.current ?? 0) === 0)
    .map((agent) => agent.name);
  const highest = Math.max(0, ...working.map((agent) => agent.resolved.current ?? 0));
  if (highest === 0) {
    return { bars: [], averageShare: null, idleNames };
  }
  const bars = working
    .map((agent) => {
      const resolved = agent.resolved.current ?? 0;
      return { id: agent.id, name: agent.name, resolved, share: resolved / highest };
    })
    .toSorted((first, second) => second.resolved - first.resolved);
  const averageShare = resolvedPerAgent === null ? null : Math.min(1, resolvedPerAgent / highest);
  return { bars, averageShare, idleNames };
}

export interface LoadRow {
  /** Null is the line for tickets nobody picked up. */
  id: string | null;
  name: string;
  open: number;
  overdue: number;
}

/** Open tickets with each person now, the late ones first, then the ones nobody took. */
export function loadNow(report: Pick<SupportPerformanceReport, "team" | "queue">): LoadRow[] {
  const people = report.team
    .filter((agent) => agent.openNow > 0)
    .map((agent) => ({
      id: agent.id,
      name: agent.name,
      open: agent.openNow,
      overdue: agent.overdueNow,
    }))
    .toSorted(
      (first, second) =>
        second.overdue - first.overdue ||
        second.open - first.open ||
        first.name.localeCompare(second.name, "pt-BR"),
    );
  if (report.queue.unassigned === 0) {
    return people;
  }
  return [
    ...people,
    {
      id: null,
      name: "Sem responsável",
      open: report.queue.unassigned,
      overdue: report.queue.unassignedOverdue,
    },
  ];
}

const STANDING_ORDER: Record<AgentStanding, number> = {
  overdue: 0,
  needs_support: 1,
  above_team: 2,
  on_par: 3,
  too_few: 4,
};

/** What needs a look first: late tickets, then who needs support; nobody-resolved last. */
export function peopleBySituation(team: readonly AgentPerformance[]): AgentPerformance[] {
  return team.toSorted(
    (first, second) =>
      STANDING_ORDER[first.standing] - STANDING_ORDER[second.standing] ||
      (second.resolved.current ?? 0) - (first.resolved.current ?? 0) ||
      first.name.localeCompare(second.name, "pt-BR"),
  );
}

/** "1 em cada 4": how often a resolved ticket comes back, from the share that did not. */
function oneInEvery(noReopen: number): string | null {
  const cameBack = 1 - noReopen;
  if (cameBack <= 0) {
    return null;
  }
  return `1 em cada ${Math.max(1, Math.round(1 / cameBack))}`;
}

function overdueReason(agent: AgentPerformance): string {
  const waited = formatMinutes(agent.oldestAwaitingMinutes);
  if (agent.overdueNow === 1) {
    return `Tem um chamado esperando resposta há ${waited}.`;
  }
  return `Tem ${count.format(agent.overdueNow)} chamados fora do prazo; o mais antigo espera há ${waited}.`;
}

function tooFewReason(agent: AgentPerformance): string {
  const resolved = agent.resolved.current ?? 0;
  if (resolved === 0) {
    return "Não resolveu chamados neste período.";
  }
  const noun = resolved === 1 ? "chamado" : "chamados";
  return `Resolveu ${count.format(resolved)} ${noun}: pouco para comparar com a equipe.`;
}

function needsSupportReason(agent: AgentPerformance): string {
  const onTime = agent.onTime.value;
  if (onTime !== null && onTime < ON_TIME_NEEDS_SUPPORT_BELOW) {
    return `Respondeu no prazo ${formatPercent(onTime)} das primeiras vezes; o mínimo é ${formatPercent(ON_TIME_NEEDS_SUPPORT_BELOW)}.`;
  }
  const own = agent.noReopen.value;
  const expected = agent.expectedNoReopen;
  const ownRatio = own === null ? null : oneInEvery(own);
  if (ownRatio === null) {
    return "Os chamados resolvidos voltam mais que o esperado para esses assuntos.";
  }
  const expectedRatio = expected === null ? null : oneInEvery(expected);
  if (expectedRatio === null) {
    return `${ownRatio} chamados resolvidos volta.`;
  }
  return `${ownRatio} chamados resolvidos volta. Nesses assuntos, o normal seria ${expectedRatio}.`;
}

function aboveTeamReason(agent: AgentPerformance): string {
  if (agent.noReopen.value === 1) {
    return "Nenhum chamado resolvido voltou.";
  }
  const expected = agent.expectedNoReopen;
  if (agent.noReopen.value === null || expected === null) {
    return "Responde no prazo e resolve de vez.";
  }
  return `Não voltaram ${formatPercent(agent.noReopen.value)} dos resolvidos; nesses assuntos o esperado era ${formatPercent(expected)}.`;
}

/** One sentence saying why the person got their word, with the numbers behind it. */
export function personReason(agent: AgentPerformance): string {
  if (agent.standing === "overdue") {
    return overdueReason(agent);
  }
  if (agent.standing === "too_few") {
    return tooFewReason(agent);
  }
  if (agent.standing === "needs_support") {
    return needsSupportReason(agent);
  }
  if (agent.standing === "above_team") {
    return aboveTeamReason(agent);
  }
  return "Em linha com a equipe nos assuntos que atendeu.";
}

export type FactTone = "good" | "bad" | "neutral";

export interface PersonFact {
  label: string;
  value: string;
  note: string;
  tone: FactTone;
}

function noReopenTone(agent: AgentPerformance): FactTone {
  const own = agent.noReopen.value;
  if (agent.standing === "too_few" || own === null || agent.expectedNoReopen === null) {
    return "neutral";
  }
  if (own < agent.expectedNoReopen - NO_REOPEN_NEEDS_SUPPORT_GAP) {
    return "bad";
  }
  return own >= agent.expectedNoReopen ? "good" : "neutral";
}

function onTimeTone(agent: AgentPerformance): FactTone {
  const own = agent.onTime.value;
  if (agent.standing === "too_few" || own === null) {
    return "neutral";
  }
  return own < ON_TIME_NEEDS_SUPPORT_BELOW ? "bad" : "good";
}

function resolvedFact(agent: AgentPerformance): PersonFact {
  const resolved = agent.resolved.current ?? 0;
  const perDay = agent.resolvedPerActiveDay;
  return {
    label: "Resolveu",
    value: count.format(resolved),
    note:
      perDay === null || resolved === 0
        ? "chamados"
        : `${oneDecimal.format(perDay)} por dia trabalhado`,
    tone: "neutral",
  };
}

function noReopenFact(agent: AgentPerformance): PersonFact {
  const own = agent.noReopen.value;
  if (own === null) {
    return { label: "Não voltaram", value: "—", note: "sem resolvidos", tone: "neutral" };
  }
  const expected = agent.expectedNoReopen;
  return {
    label: "Não voltaram",
    value: formatPercent(own),
    note: expected === null ? "dos resolvidos" : `o esperado era ${formatPercent(expected)}`,
    tone: noReopenTone(agent),
  };
}

function ratingFact(agent: AgentPerformance): PersonFact {
  const { value, sample } = agent.rating;
  if (value === null) {
    return { label: "Nota", value: "—", note: "nenhuma nota", tone: "neutral" };
  }
  return {
    label: "Nota",
    value: oneDecimal.format(value),
    note: `${count.format(sample)} ${sample === 1 ? "nota" : "notas"}`,
    tone: "neutral",
  };
}

/** The five labeled facts beside each person, each with the note that makes it readable. */
export function personFacts(agent: AgentPerformance): PersonFact[] {
  return [
    resolvedFact(agent),
    {
      label: "Responde em",
      value: formatMinutes(agent.firstResponseMinutes),
      note: "1ª resposta, normalmente",
      tone: "neutral",
    },
    {
      label: "No prazo",
      value: agent.onTime.value === null ? "—" : formatPercent(agent.onTime.value),
      note: "das 1ªs respostas",
      tone: onTimeTone(agent),
    },
    noReopenFact(agent),
    ratingFact(agent),
  ];
}
