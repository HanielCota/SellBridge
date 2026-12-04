import type { ReactNode } from "react";
import { Icon } from "@/components/icons/icon";
import { ArrowDownIcon, ArrowRightIcon, ArrowUpIcon } from "@/components/icons/solar";
import {
  formatReportValue,
  reportChange,
  targetLabel,
  targetStatus,
  type ChangeTone,
} from "@/features/report-kit/report-format";
import { Hint } from "@/components/ui/hint";
import { indicatorTone, rateMeter } from "@/features/report-kit/indicator-view";
import type { ReportIndicatorRow, ReportMetricRow } from "@/features/report-kit/report-model";
import { cn } from "@/lib/utils";
import { ReportCard } from "./report-card";

const TONE_CLASSES: Record<ChangeTone, string> = {
  good: "text-brand-text",
  bad: "text-destructive",
  neutral: "text-muted-foreground",
};
const TONE_WORDS: Record<ChangeTone, string> = {
  good: "melhorou",
  bad: "piorou",
  neutral: "variou",
};
const ARROWS = { up: ArrowUpIcon, down: ArrowDownIcon, flat: ArrowRightIcon } as const;

/** The value that is compared: the rate when there is one, else the count. */
export function headline(row: ReportMetricRow): {
  value: number | null;
  format: ReportMetricRow["rateFormat"];
} {
  if (row.rate !== null) {
    return { value: row.rate, format: row.rateFormat };
  }
  return { value: row.count, format: row.countFormat };
}

export function ChangeCell({
  row,
  align = "end",
  running = null,
}: {
  row: ReportMetricRow;
  /** "start" in a card, where the comparison reads under the figure. */
  align?: "start" | "end";
  /** "mês em andamento" while the period runs: said instead of a change that is not final. */
  running?: string | null;
}) {
  const { value, format } = headline(row);
  const change = reportChange(value, row.previous, format, row.sense);
  if (change === null || row.previous === null) {
    return <span className="text-muted-foreground">—</span>;
  }
  if (running !== null) {
    return <span className="text-muted-foreground">{running}</span>;
  }
  const Arrow = ARROWS[change.direction];
  return (
    <span className={cn("flex flex-col", align === "start" ? "items-start" : "items-end")}>
      <span className={cn("inline-flex items-center gap-1 font-medium", TONE_CLASSES[change.tone])}>
        <Icon icon={Arrow} className="size-3" weight="bold" aria-hidden="true" />
        <span className="sr-only">{TONE_WORDS[change.tone]}:</span>
        {change.amount}
      </span>
      <span className="text-xs text-muted-foreground">
        antes {formatReportValue(row.previous, format)}
      </span>
    </span>
  );
}

const TONE_DOTS: Record<ChangeTone, string> = {
  good: "bg-brand",
  bad: "bg-destructive",
  neutral: "bg-muted-foreground/60",
};
const TONE_PILLS: Record<ChangeTone, string> = {
  good: "bg-brand/15 text-brand-text",
  bad: "bg-destructive/15 text-destructive",
  neutral: "bg-muted text-muted-foreground",
};
const TONE_STATUS: Record<ChangeTone, string> = {
  good: "está bem",
  bad: "pede atenção",
  neutral: "sem comparação",
};
const METER_FILLS: Record<ReportMetricRow["sense"], string> = {
  lower_is_better: "bg-destructive",
  higher_is_better: "bg-chart-brand",
  neutral: "bg-muted-foreground",
};

/** "11 de 83 pedidos" when the row has both a count and a rate; the base alone otherwise. */
function baseLine(row: ReportMetricRow): string | null {
  if (row.rate !== null && row.count !== null && row.base !== null) {
    return `${formatReportValue(row.count, row.countFormat)} ${row.base}`;
  }
  return row.base;
}

/** The pill in words: the figure, what it is out of, the goal and the previous period. */
function pillHint(row: ReportMetricRow): string {
  const { value, format } = headline(row);
  const shown = value === null ? "sem dado" : formatReportValue(value, format);
  const base = baseLine(row);
  const sentences = [`${row.label}: ${shown}${base === null ? "" : ` (${base})`}`];
  const goal = targetStatus(value, row.target);
  if (goal !== null && row.target !== null) {
    sentences.push(`${goal.label}, que é ${targetLabel(row.target, format)}`);
  }
  if (row.previous !== null) {
    sentences.push(`no período anterior: ${formatReportValue(row.previous, format)}`);
  }
  return `${sentences.join("; ")}.`;
}

/** How far a rate is from its goal, in points: what is missing, or the room left. */
function meterHint(row: ReportMetricRow): string | undefined {
  if (row.rate === null || row.target === null) {
    return undefined;
  }
  const gap = Math.abs(row.rate - row.target.value);
  const points = reportChange(gap, 0, "rate", "neutral")?.amount ?? "0 p.p.";
  const met = targetStatus(row.rate, row.target)?.met === true;
  if (met) {
    return `Dentro da meta: sobram ${points} até o limite de ${targetLabel(row.target, row.rateFormat)}.`;
  }
  return `Fora da meta: faltam ${points} para voltar a ${targetLabel(row.target, row.rateFormat)}.`;
}

/** The change and the earlier value; while the period runs, only the word that says so. */
function changeParts(row: ReportMetricRow, running: string | null): (string | undefined)[] {
  const { value, format } = headline(row);
  const change = reportChange(value, row.previous, format, row.sense);
  if (change === null || row.previous === null) {
    return [];
  }
  if (running !== null) {
    return [running];
  }
  return [change.amount, `antes ${formatReportValue(row.previous, format)}`];
}

/** The goal's verdict, the change and the earlier value, in one pill colored by the verdict. */
function ChangePill({
  row,
  tone,
  running,
}: {
  row: ReportMetricRow;
  tone: ChangeTone;
  running: string | null;
}) {
  const { value, format } = headline(row);
  const change = reportChange(value, row.previous, format, row.sense);
  const goal = targetStatus(value, row.target);
  if (change === null && goal === null) {
    return null;
  }
  const parts = [goal?.label, ...changeParts(row, running)].filter((part) => part !== undefined);
  const Arrow = change === null || running !== null ? null : ARROWS[change.direction];
  return (
    <Hint label={pillHint(row)}>
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap tabular-nums",
          TONE_PILLS[tone],
        )}
      >
        {Arrow === null ? null : (
          <Icon icon={Arrow} className="size-3" weight="bold" aria-hidden="true" />
        )}
        {parts.join(" · ")}
      </span>
    </Hint>
  );
}

/** The figure; a rate also draws a meter with its goal marked when it has one. */
function IndicatorValue({ row }: { row: ReportMetricRow }) {
  const { value, format } = headline(row);
  const shown = value === null ? "—" : formatReportValue(value, format);
  if (row.rate === null || row.rateFormat !== "rate") {
    return <span className="text-base font-semibold tabular-nums">{shown}</span>;
  }
  const goal = row.target?.value ?? null;
  const meter = rateMeter(row.rate, goal);
  return (
    <span className="block space-y-1.5">
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-base font-semibold tabular-nums">{shown}</span>
        {row.target === null ? null : (
          <span className="text-xs text-muted-foreground">
            meta {targetLabel(row.target, row.rateFormat)}
          </span>
        )}
      </span>
      <Hint label={meterHint(row)}>
        <span className="relative block h-2 rounded-full bg-foreground/12">
          <span
            className={cn("absolute inset-y-0 left-0 rounded-full", METER_FILLS[row.sense])}
            style={{ width: `${meter.fill * 100}%` }}
          />
          {meter.goal === null ? null : (
            <span
              className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground"
              style={{ left: `${meter.goal * 100}%` }}
            />
          )}
        </span>
      </Hint>
    </span>
  );
}

function IndicatorItem({ row, running }: { row: ReportMetricRow; running: string | null }) {
  const tone = indicatorTone(row, running !== null);
  const base = baseLine(row);
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-t border-border py-3 @3xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,14rem)_17rem] @3xl:gap-x-6">
      <span aria-hidden="true" className={cn("size-2.5 rounded-full", TONE_DOTS[tone])} />
      <span className="min-w-0">
        <span className="block font-medium">
          {/* Its own element, so the label reads (and is found) apart from the status said aloud. */}
          <span>{row.label}</span>
          <span className="sr-only">: {TONE_STATUS[tone]}</span>
        </span>
        {base === null ? null : <span className="block text-xs text-muted-foreground">{base}</span>}
      </span>
      <span className="col-start-2 @3xl:col-start-auto">
        <IndicatorValue row={row} />
      </span>
      <span className="col-start-2 @3xl:col-start-auto @3xl:justify-self-end">
        <ChangePill row={row} tone={tone} running={running} />
      </span>
    </li>
  );
}

/** The groups of the table: each title with the rows under it, until the next title. */
function groupsOf(rows: readonly ReportIndicatorRow[]) {
  const groups: { label: string | null; note: string | null; rows: ReportMetricRow[] }[] = [];
  for (const row of rows) {
    if (row.kind === "group") {
      groups.push({ label: row.label, note: row.note, rows: [] });
      continue;
    }
    const last = groups.at(-1);
    if (last === undefined) {
      groups.push({ label: null, note: null, rows: [row] });
      continue;
    }
    last.rows.push(row);
  }
  return groups;
}

/**
 * Each indicator on one line: a dot that says good or bad before reading, the figure (rates with
 * a meter and their goal), and one pill with the goal's verdict and the change since before.
 */
export function IndicatorTable({
  rows,
  nested = false,
  actions,
  running = null,
}: {
  rows: readonly ReportIndicatorRow[];
  /** Inside another card: no border of its own, gray, with white groups. */
  nested?: boolean;
  actions?: ReactNode;
  /** "mês em andamento" while the period runs: no red or green change until it is over. */
  running?: string | null;
}) {
  return (
    <ReportCard
      title="Indicadores"
      note="Este período comparado com o anterior."
      actions={actions}
      className={nested ? "border-0 bg-muted/70 shadow-none" : undefined}
    >
      {/* Each group sits in its own tinted block with a real heading, so orders and money read as
          two parts at a glance. */}
      <div className="space-y-4">
        {groupsOf(rows).map((group, index) => (
          <section
            key={group.label ?? `group-${index}`}
            aria-label={group.label ?? undefined}
            className={cn("rounded-2xl px-4 pt-4 pb-1", nested ? "bg-card" : "bg-muted/70")}
          >
            {group.label === null ? null : (
              <div className="mb-2">
                <h3 className="text-base font-semibold">{group.label}</h3>
                {group.note === null ? null : (
                  <p className="text-xs text-muted-foreground">{group.note}</p>
                )}
              </div>
            )}
            {/* Sized by its own width: inside another card the four columns need more room. */}
            <ul className="@container">
              {group.rows.map((row) => (
                <IndicatorItem key={row.label} row={row} running={running} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </ReportCard>
  );
}
