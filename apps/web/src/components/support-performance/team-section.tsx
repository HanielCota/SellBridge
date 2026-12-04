import { STAFF_ROLE_LABELS } from "@sellbridge/shared/staff-access";
import type {
  AgentPerformance,
  SupportPerformanceReport,
} from "@sellbridge/shared/support-performance";
import { Link } from "@tanstack/react-router";
import { AdminGrid, AdminPanel } from "@/components/admin-console";
import { ReportHeadlines } from "@/components/report-kit/report-headlines";
import { supportRunningLabel } from "@/features/report-kit/period-progress";
import { standingCopy, tenureText, type StandingTone } from "@/features/support/performance-format";
import {
  loadNow,
  peopleBySituation,
  personFacts,
  personReason,
  resolvedRanking,
  teamHeadlineRows,
  type FactTone,
  type LoadRow,
} from "@/features/support/performance-team";
import { initials } from "@/lib/initials";
import { cn } from "@/lib/utils";

/*
 * The team tab: how the team did (the report cards), who carried the queue, what is with each
 * person now, and every person as a wide row with the reason for their word and five facts.
 */

const count = new Intl.NumberFormat("pt-BR");
const oneDecimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

const PILL_CLASSES: Record<StandingTone, string> = {
  danger: "bg-destructive/12 text-destructive",
  warning: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  good: "bg-brand/15 text-brand-text",
  muted: "bg-muted text-muted-foreground",
};

const FACT_TONES: Record<FactTone, string> = {
  good: "text-brand-text",
  bad: "text-destructive",
  neutral: "",
};

function Pill({ tone, children }: { tone: StandingTone; children: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        PILL_CLASSES[tone],
      )}
    >
      {children}
    </span>
  );
}

function ResolvedBars({ report }: { report: SupportPerformanceReport }) {
  const perAgent = report.overview.resolvedPerAgent;
  const ranking = resolvedRanking(report.team, perAgent);
  const averageText =
    perAgent === null
      ? ""
      : ` A linha cinza é a média da equipe (${oneDecimal.format(perAgent)} por pessoa).`;
  return (
    <AdminPanel
      title="Quem resolveu mais"
      description={`Chamados resolvidos no período.${averageText}`}
    >
      {ranking.bars.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          Ninguém resolveu chamados neste período.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {ranking.bars.map((bar) => (
            <li
              key={bar.id}
              className="grid grid-cols-[minmax(0,8.5rem)_1fr_2.5rem] items-center gap-3 text-sm"
            >
              <span className="truncate">{bar.name}</span>
              <span aria-hidden="true" className="relative h-2.5 rounded-full bg-muted">
                <span
                  className="absolute inset-y-0 left-0 rounded-full bg-chart-brand"
                  style={{ width: `${bar.share * 100}%` }}
                />
                {ranking.averageShare === null ? null : (
                  <span
                    className="absolute -inset-y-1.5 w-0.5 rounded-full bg-foreground/35"
                    style={{ left: `${ranking.averageShare * 100}%` }}
                  />
                )}
              </span>
              <b className="text-right font-semibold tabular-nums">{count.format(bar.resolved)}</b>
            </li>
          ))}
        </ul>
      )}
      {ranking.idleNames.length === 0 ? null : (
        <p className="mt-4 text-xs text-muted-foreground">
          {ranking.idleNames.join(", ")}{" "}
          {ranking.idleNames.length === 1 ? "não resolveu" : "não resolveram"} chamados neste
          período.
        </p>
      )}
    </AdminPanel>
  );
}

function LoadCell({ row }: { row: LoadRow }) {
  if (row.id === null) {
    return <Pill tone="warning">ninguém pegou</Pill>;
  }
  if (row.overdue === 0) {
    return <Pill tone="muted">nenhum</Pill>;
  }
  return (
    <Pill tone="danger">{`${count.format(row.overdue)} ${row.overdue === 1 ? "atrasado" : "atrasados"}`}</Pill>
  );
}

function LoadNowCard({ report }: { report: SupportPerformanceReport }) {
  const rows = loadNow(report);
  return (
    <AdminPanel
      title="Com cada um agora"
      description="Chamados abertos sob responsabilidade de cada pessoa neste momento."
    >
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          Nenhum chamado aberto agora.
        </p>
      ) : (
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="pb-2 text-left font-medium">
                Pessoa
              </th>
              <th scope="col" className="pb-2 text-right font-medium">
                Abertos
              </th>
              <th scope="col" className="pb-2 text-right font-medium">
                Fora do prazo
              </th>
            </tr>
          </thead>
          <tbody className="divide-y border-t">
            {rows.map((row) => (
              <tr key={row.id ?? "unassigned"}>
                <th
                  scope="row"
                  className={cn(
                    "py-2.5 text-left",
                    row.id === null ? "font-semibold" : "font-normal",
                  )}
                >
                  {row.name}
                </th>
                <td className="py-2.5 text-right">{count.format(row.open)}</td>
                <td className="py-2.5 text-right">
                  <LoadCell row={row} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </AdminPanel>
  );
}

function PersonFacts({ agent }: { agent: AgentPerformance }) {
  return (
    <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
      {personFacts(agent).map((fact) => (
        <div key={fact.label} className="flex flex-col rounded-xl bg-card px-3 py-2.5">
          <dt className="text-xs text-muted-foreground">{fact.label}</dt>
          <dd className={cn("text-lg font-semibold tabular-nums", FACT_TONES[fact.tone])}>
            {fact.value}
          </dd>
          <dd className="text-xs text-muted-foreground">{fact.note}</dd>
        </div>
      ))}
    </dl>
  );
}

function PersonRow({ agent }: { agent: AgentPerformance }) {
  const standing = standingCopy(agent);
  return (
    <li className="flex">
      <Link
        from="/admin/chamados/metricas"
        to="/admin/chamados/metricas"
        search={(previous) => ({ ...previous, pessoa: agent.id })}
        className="grid w-full gap-4 rounded-2xl bg-muted/70 p-4 transition-colors hover:bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-5"
      >
        <div className="min-w-0">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold"
            >
              {initials(agent.name)}
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">{agent.name}</span>
              <span className="block text-xs text-muted-foreground">
                {STAFF_ROLE_LABELS[agent.role]} · {tenureText(agent)}
              </span>
            </span>
          </div>
          <p className="mt-2.5 text-sm">
            <Pill tone={standing.tone}>{standing.text}</Pill> {personReason(agent)}
          </p>
        </div>
        <PersonFacts agent={agent} />
      </Link>
    </li>
  );
}

function PeoplePanel({ report }: { report: SupportPerformanceReport }) {
  return (
    <AdminPanel
      title="Pessoas"
      description="Cada chamado conta para quem o resolveu. Clique na pessoa para ver a ficha dela."
      count={report.team.length}
    >
      {report.team.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          Ninguém na equipe de suporte ainda. Convide em Equipe.
        </p>
      ) : (
        <ul className="grid auto-rows-fr gap-3">
          {peopleBySituation(report.team).map((agent) => (
            <PersonRow key={agent.id} agent={agent} />
          ))}
        </ul>
      )}
    </AdminPanel>
  );
}

export function TeamSection({ report }: { report: SupportPerformanceReport }) {
  return (
    <>
      <ReportHeadlines
        rows={teamHeadlineRows(report)}
        columns={5}
        running={supportRunningLabel(report)}
      />
      <AdminGrid>
        <ResolvedBars report={report} />
        <LoadNowCard report={report} />
      </AdminGrid>
      <PeoplePanel report={report} />
    </>
  );
}
