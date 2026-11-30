import { formatReportValue } from "@/features/report-kit/report-format";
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

function HeadlineCard({ row, lead }: { row: ReportMetricRow; lead: boolean }) {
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
        {/* A card without a rate keeps its line empty, so every row of cards is one height. */}
        {row.rate === null ? (
          <dd aria-hidden="true" className="text-footnote">
            &nbsp;
          </dd>
        ) : (
          <dd className="text-footnote text-muted-foreground tabular-nums">
            {formatReportValue(row.rate, row.rateFormat)} {row.base}
          </dd>
        )}
        <dd className="mt-auto text-footnote">
          <ChangeCell row={row} align="start" />
        </dd>
      </div>
    </Hint>
  );
}

/** The figures the report leads with, compared with the period before; the first stands out. */
export function ReportHeadlines({ rows }: { rows: readonly ReportMetricRow[] }) {
  if (rows.length === 0) {
    return null;
  }
  return (
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {rows.map((row, index) => (
        <HeadlineCard key={row.label} row={row} lead={index === 0} />
      ))}
    </dl>
  );
}
