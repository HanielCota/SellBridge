import { formatReportValue, targetLabel, targetStatus } from "@/features/report-kit/report-format";
import type { ReportMetricRow } from "@/features/report-kit/report-model";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import { ChangeCell } from "./indicator-table";

/** What the card counts, in a sentence: the base alone, or the rate with what it is out of. */
function headlineHint(row: ReportMetricRow): string | undefined {
  if (row.base === null) {
    return undefined;
  }
  if (row.rate === null || row.count === null) {
    return `${row.label}: ${row.base}`;
  }
  return `${row.label}: ${formatReportValue(row.count, row.countFormat)} ${row.base}, ${formatReportValue(row.rate, row.rateFormat)} do total`;
}

/**
 * Under the figure: its rate, else where it stands against its target ("na meta · meta ≥ 90%").
 * A card with neither keeps the line empty, so every row of cards is one height.
 */
function SecondLine({ row }: { row: ReportMetricRow }) {
  if (row.rate !== null) {
    return (
      <dd className="text-footnote text-muted-foreground tabular-nums">
        {formatReportValue(row.rate, row.rateFormat)} {row.base}
      </dd>
    );
  }
  const status = targetStatus(row.count, row.target);
  if (status === null || row.target === null) {
    return (
      <dd aria-hidden="true" className="text-footnote">
        &nbsp;
      </dd>
    );
  }
  const limitWord = row.target.kind === "min" ? "meta" : "limite";
  return (
    <dd className="text-footnote tabular-nums">
      <span className={cn("font-medium", status.met ? "text-brand-text" : "text-destructive")}>
        {status.label}
      </span>
      <span className="text-muted-foreground">
        {" "}
        · {limitWord} {targetLabel(row.target, row.countFormat)}
      </span>
    </dd>
  );
}

function HeadlineCard({
  row,
  lead,
  running,
}: {
  row: ReportMetricRow;
  lead: boolean;
  running: string | null;
}) {
  return (
    <Hint label={headlineHint(row)}>
      <div
        className={cn(
          "surface-card flex min-w-0 flex-col gap-1 rounded-3xl p-5",
          lead ? "bg-brand/10" : "bg-card",
        )}
      >
        <dt
          className={cn(
            "text-footnote",
            lead ? "font-medium text-brand-text" : "text-muted-foreground",
          )}
        >
          {row.label}
        </dt>
        <dd className="font-heading text-2xl leading-tight font-semibold tracking-tight tabular-nums">
          {row.count === null ? "—" : formatReportValue(row.count, row.countFormat)}
        </dd>
        <SecondLine row={row} />
        <dd className="mt-auto text-footnote">
          <ChangeCell row={row} align="start" running={running} />
        </dd>
      </div>
    </Hint>
  );
}

/** The figures the report leads with, compared with the period before; the first stands out. */
export function ReportHeadlines({
  rows,
  columns = rows.length >= 5 ? 5 : 4,
  running = null,
}: {
  rows: readonly ReportMetricRow[];
  columns?: 4 | 5;
  /** "mês em andamento" while the period runs: said instead of a change that is not final. */
  running?: string | null;
}) {
  if (rows.length === 0) {
    return null;
  }
  return (
    <dl
      className={cn(
        "grid gap-4 sm:grid-cols-2",
        columns === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3 xl:grid-cols-5",
      )}
    >
      {rows.map((row, index) => (
        <HeadlineCard key={row.label} row={row} lead={index === 0} running={running} />
      ))}
    </dl>
  );
}
