import type {
  LateWaitBucket,
  LateWaitKey,
  SupportPerformanceReport,
} from "@sellbridge/shared/support-performance";
import { cn } from "@/lib/utils";

/*
 * "Fora do prazo agora" as a picture of right now: the late tickets by how long they have waited,
 * each bar split by who has them, so a forgotten ticket and an overloaded person both show.
 */

const LATE_WAIT_LABELS: Record<LateWaitKey, string> = {
  up_to_2h: "até 2 h",
  from_2h_to_8h: "2 a 8 h",
  from_8h_to_24h: "8 a 24 h",
  over_24h: "mais de 24 h",
};

// The site's own chart colours (the subjects chart uses the same set); "sem responsável" in amber,
// since nobody has those tickets.
const AGENT_FILLS = [
  "bg-chart-brand",
  "bg-[var(--finance-cost)]",
  "bg-[var(--finance-refund)]",
  "bg-[var(--finance-fee)]",
  "bg-chart-compare",
] as const;
const NO_AGENT_FILL = "bg-amber-500";
const NO_AGENT_LABEL = "Sem responsável";
// Bars stop short of the top so the count above the tallest one still fits.
const BAR_ROOM = 0.8;

interface Legend {
  fillOf: (agentId: string | null) => string;
  entries: { agentId: string | null; name: string; fill: string }[];
}

/** One colour per person with late tickets, in the order they first appear; "sem responsável" grey. */
function legendOf(buckets: readonly LateWaitBucket[], report: SupportPerformanceReport): Legend {
  const names = new Map(report.team.map((agent) => [agent.id, agent.name]));
  const ids = [...new Set(buckets.flatMap((bucket) => bucket.byAgent.map((part) => part.agentId)))];
  const fills = new Map(
    ids
      .filter((id) => id !== null)
      .map((id, index) => [id, AGENT_FILLS[index % AGENT_FILLS.length] ?? NO_AGENT_FILL]),
  );
  const fillOf = (agentId: string | null) =>
    agentId === null ? NO_AGENT_FILL : (fills.get(agentId) ?? NO_AGENT_FILL);
  const entries = ids.map((agentId) => ({
    agentId,
    name: agentId === null ? NO_AGENT_LABEL : (names.get(agentId) ?? "Alguém da equipe"),
    fill: fillOf(agentId),
  }));
  return { fillOf, entries };
}

function LateWaitBar({
  bucket,
  ceiling,
  legend,
}: {
  bucket: LateWaitBucket;
  ceiling: number;
  legend: Legend;
}) {
  const names = new Map(legend.entries.map((entry) => [entry.agentId, entry.name]));
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
      <span
        className={cn(
          "text-xs font-semibold tabular-nums",
          bucket.total === 0 ? "text-muted-foreground" : null,
        )}
      >
        {bucket.total}
      </span>
      <span
        className="flex min-h-1.5 w-full max-w-16 flex-col-reverse overflow-hidden rounded-t-lg rounded-b-sm bg-muted"
        style={{ height: `${((bucket.total / ceiling) * BAR_ROOM * 100).toFixed(1)}%` }}
      >
        {bucket.byAgent.map((part) => (
          <span
            key={part.agentId ?? "none"}
            title={`${names.get(part.agentId) ?? NO_AGENT_LABEL}: ${part.count}`}
            className={cn("block min-h-0 basis-0", legend.fillOf(part.agentId))}
            style={{ flexGrow: part.count }}
          />
        ))}
      </span>
    </div>
  );
}

/** The late tickets right now by wait (até 2 h … mais de 24 h), each bar split by person. */
export function LateWaitBars({ report }: { report: SupportPerformanceReport }) {
  const buckets = report.health.lateByWait;
  const legend = legendOf(buckets, report);
  const ceiling = Math.max(1, ...buckets.map((bucket) => bucket.total));
  return (
    <figure
      aria-label="Chamados fora do prazo agora, por tempo de espera e por pessoa"
      className="flex min-w-0 flex-1 flex-col gap-2"
    >
      <div className="flex min-h-28 flex-1 items-end gap-3 shadow-[inset_0_-1px_0_var(--border)]">
        {buckets.map((bucket) => (
          <LateWaitBar key={bucket.key} bucket={bucket} ceiling={ceiling} legend={legend} />
        ))}
      </div>
      <div className="flex gap-3">
        {buckets.map((bucket) => (
          <span
            key={bucket.key}
            className="min-w-0 flex-1 text-center text-xs text-muted-foreground"
          >
            {LATE_WAIT_LABELS[bucket.key]}
          </span>
        ))}
      </div>
      {legend.entries.length === 0 ? null : (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {legend.entries.map((entry) => (
            <li key={entry.agentId ?? "none"} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={cn("size-2.5 rounded-sm", entry.fill)} />
              {entry.name}
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}
