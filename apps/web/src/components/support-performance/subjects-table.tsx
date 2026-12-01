import {
  subjectKeyOf,
  type SubjectPerformance,
  type SupportPerformanceReport,
} from "@sellbridge/shared/support-performance";
import { Link } from "@tanstack/react-router";
import { AdminPanel } from "@/components/admin-console";
import {
  EMPTY_FIGURE,
  ORIGIN_LABELS,
  formatRate,
  formatRating,
  subjectLabel,
  subjectQueueSearch,
  topicLabel,
} from "@/features/support/performance-format";
import {
  subjectFactsText,
  topicSummaries,
  type TopicSummary,
} from "@/features/support/performance-subjects";
import { cn } from "@/lib/utils";
import { TopicsChart, TopicsLegend } from "./topics-chart";

/*
 * Complaints by subject: one card per topic with its total and how it moved, then its
 * situations, the most opened first, each with a bar of its size and only the facts measured.
 */

const count = new Intl.NumberFormat("pt-BR");
const RISING_FROM = 3;

function deltaTone(difference: number): string {
  if (difference >= RISING_FROM) {
    return "bg-destructive/12 text-destructive";
  }
  if (difference < 0) {
    return "bg-brand/15 text-brand-text";
  }
  return "bg-muted text-muted-foreground";
}

function deltaText(difference: number): string {
  if (difference === 0) {
    return "igual a antes";
  }
  return `${difference > 0 ? "+" : "−"}${count.format(Math.abs(difference))} que antes`;
}

function DeltaPill({ current, previous }: { current: number; previous: number }) {
  const difference = current - previous;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap tabular-nums",
        deltaTone(difference),
      )}
    >
      {deltaText(difference)}
    </span>
  );
}

function TopicFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col rounded-xl bg-card px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function SubjectItem({
  subject,
  topicTotal,
  bestName,
}: {
  subject: SubjectPerformance;
  topicTotal: number;
  bestName: string | null;
}) {
  const facts = subjectFactsText(subject);
  const share = topicTotal === 0 ? 0 : subject.opened.current / topicTotal;
  const difference = subject.opened.current - subject.opened.previous;
  return (
    <li>
      <Link
        to="/admin/chamados"
        search={subjectQueueSearch(subject)}
        className="block rounded-xl px-3 py-2.5 outline-none transition-colors hover:bg-card focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="flex items-baseline justify-between gap-3 text-sm">
          <span className="min-w-0 truncate font-medium">{subjectLabel(subject)}</span>
          <span className="flex shrink-0 items-baseline gap-2 tabular-nums">
            {difference === 0 ? null : (
              <span
                className={cn(
                  "text-xs",
                  difference >= RISING_FROM && "font-medium text-destructive",
                  difference < 0 && "text-brand-text",
                  difference > 0 && difference < RISING_FROM && "text-muted-foreground",
                )}
              >
                {difference > 0 ? "+" : "−"}
                {count.format(Math.abs(difference))}
              </span>
            )}
            <b className="font-semibold">{count.format(subject.opened.current)}</b>
          </span>
        </span>
        <span aria-hidden="true" className="mt-1.5 block h-1.5 rounded-full bg-card">
          <span
            className="block h-full rounded-full bg-chart-brand"
            style={{ width: `${share * 100}%` }}
          />
        </span>
        {facts === null && bestName === null ? null : (
          <span className="mt-1.5 block text-xs text-muted-foreground">
            {facts ?? "Nenhum resolvido ainda"}
            {bestName === null ? null : ` · melhor resultado: ${bestName}`}
          </span>
        )}
      </Link>
    </li>
  );
}

function TopicCard({
  topic,
  showOrigin,
  nameOf,
}: {
  topic: TopicSummary;
  showOrigin: boolean;
  nameOf: (id: string | null) => string | null;
}) {
  return (
    <section
      aria-label={topicLabel(topic.origin, topic.category)}
      className="flex flex-col gap-3 rounded-2xl bg-muted/70 p-4"
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold">
            {topicLabel(topic.origin, topic.category)}
            {showOrigin ? (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {ORIGIN_LABELS[topic.origin]}
              </span>
            ) : null}
          </h3>
          <p className="text-2xl font-semibold tracking-tight tabular-nums">
            {count.format(topic.opened)}
            <span className="ml-1.5 text-sm font-normal tracking-normal text-muted-foreground">
              {topic.opened === 1 ? "chamado" : "chamados"}
            </span>
          </p>
        </div>
        <DeltaPill current={topic.opened} previous={topic.previous} />
      </header>
      <dl className="grid grid-cols-2 gap-2">
        <TopicFact label="Sem reabrir" value={formatRate(topic.noReopen)} />
        <TopicFact
          label="Nota"
          value={topic.rating.value === null ? EMPTY_FIGURE : formatRating(topic.rating.value)}
        />
      </dl>
      <ul className="-mx-1 flex flex-col">
        {topic.subjects.map((subject) => (
          <SubjectItem
            key={subjectKeyOf(subject)}
            subject={subject}
            topicTotal={topic.opened}
            bestName={nameOf(subject.bestAgentId)}
          />
        ))}
      </ul>
    </section>
  );
}

function TopicsChartCard({ report }: { report: SupportPerformanceReport }) {
  return (
    <AdminPanel title={`Temas por ${report.bucket === "day" ? "dia" : "semana"}`}>
      <div className="flex flex-col gap-5">
        <TopicsLegend />
        <figure aria-label="Gráfico: chamados por tema" className="relative h-64 overflow-hidden">
          <TopicsChart report={report} />
        </figure>
      </div>
    </AdminPanel>
  );
}

function SubjectsCard({ report }: { report: SupportPerformanceReport }) {
  const names = new Map(
    report.team.map((agent) => [agent.id, agent.name.split(" ")[0] ?? agent.name]),
  );
  const nameOf = (id: string | null) => (id === null ? null : (names.get(id) ?? null));
  const topics = topicSummaries(report.subjects);
  const showOrigin = new Set(report.subjects.map((subject) => subject.origin)).size > 1;
  return (
    <AdminPanel
      title="Assuntos"
      description="Cada tema com as situações que os clientes escolheram. Clique numa situação para ver os chamados."
      count={topics.length}
    >
      {topics.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          Os assuntos aparecem aqui assim que chegarem chamados.
        </p>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {topics.map((topic) => (
            <TopicCard key={topic.key} topic={topic} showOrigin={showOrigin} nameOf={nameOf} />
          ))}
        </div>
      )}
    </AdminPanel>
  );
}

export function SubjectsSection({ report }: { report: SupportPerformanceReport }) {
  return (
    <>
      <TopicsChartCard report={report} />
      <SubjectsCard report={report} />
    </>
  );
}
