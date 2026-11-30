import { useQuery } from "@tanstack/react-query";
import { adminQueueNowQueryOptions } from "@/features/admin-report/admin-report.queries";
import { cn } from "@/lib/utils";

/**
 * "Agora, na fila": the queue at this moment, kept apart from the month the cards below cover,
 * so a closed month never shows today's late tickets as its own.
 */
export function QueueNowStrip() {
  const query = useQuery(adminQueueNowQueryOptions());
  if (query.data === undefined) {
    return null;
  }
  const { open, overdue, overdueLimit, unassigned } = query.data;
  return (
    <section
      aria-label="A fila agora"
      className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-muted px-4 py-3 text-sm print:hidden"
    >
      <span className="text-muted-foreground">Agora, na fila:</span>
      <span>
        <b className="tabular-nums">{open}</b> {open === 1 ? "aberto" : "abertos"}
      </span>
      <span className="flex items-center gap-2">
        <span>
          <b className={cn("tabular-nums", overdue > 0 && "text-destructive")}>{overdue}</b> fora do
          prazo
        </span>
        <span className="rounded-full bg-card px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
          limite {overdueLimit}
        </span>
      </span>
      <span>
        <b className="tabular-nums">{unassigned}</b> sem responsável
      </span>
    </section>
  );
}
