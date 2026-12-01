import { StarIcon } from "@/components/icons/solar";
import { buttonVariants } from "@/components/ui/button";
import { Icon } from "@/components/icons/icon";
import type {
  HealthDrillItem,
  HealthLevel,
  HealthMetricKey,
  SupportHealthMetric,
  SupportPerformanceReport,
} from "@sellbridge/shared/support-performance";
import { Link } from "@tanstack/react-router";
import { SmartDate } from "@/components/data/smart-date";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { bucketLabel, bucketTitle, subjectFullLabel } from "@/features/support/performance-format";
import {
  bucketMetTarget,
  DRILL_DOWN_CAPTIONS,
  DRILL_DOWN_EMPTY,
  drillDetailText,
  formatHealthValue,
  HEALTH_METRIC_LABELS,
  healthForecast,
  healthSeriesValue,
  healthTargetShort,
} from "@/features/support/performance-health";
import { cn } from "@/lib/utils";
import { LateWaitBars } from "./late-wait-bars";

/*
 * The tickets behind the chosen target: on the left the target bucket by bucket as plain bars
 * with their value written in, on the right the latest tickets that count against it. One
 * accent per card: the target's level colours the sentence and the values.
 */

const SeeAllIcon = ACTION_ICONS.seeAll.icon;
const count = new Intl.NumberFormat("pt-BR");
const BARS_SHOWN = 10;
const CASES_SHOWN = 3;
// Ten bars with their value inside need about 36rem: in a narrower box (a phone, or half the
// page beside the menu) the dates read "25/1" and the "100%" touch, so it shows the latest ones.
const BARS_WHEN_NARROW = 5;

const LEVEL_TEXT: Record<HealthLevel, string> = {
  off_target: "text-destructive",
  warning: "text-amber-700 dark:text-amber-300",
  on_target: "text-brand-text",
  insufficient: "text-muted-foreground",
};

const MISS_BAR: Record<HealthLevel, string> = {
  off_target: "bg-destructive",
  warning: "bg-amber-500",
  on_target: "bg-amber-500",
  insufficient: "bg-muted-foreground/40",
};

function ceilingOf(metric: SupportHealthMetric, values: readonly number[]): number {
  if (metric.key === "rating") {
    return 5;
  }
  if (metric.key === "overdue_now") {
    return Math.max(metric.target * 2, ...values.map((value) => value * 1.25), 1);
  }
  return 1;
}

// Bars stop short of the top so the tallest one never touches the card's edge.
const BAR_ROOM = 0.86;

function WeeklyBar({
  metric,
  point,
  ceiling,
  title,
  hiddenWhenNarrow,
}: {
  metric: SupportHealthMetric;
  point: { start: string; value: number | null };
  ceiling: number;
  title: string;
  hiddenWhenNarrow: boolean;
}) {
  const met = point.value !== null && bucketMetTarget(metric.key, point.value, metric.target);
  return (
    <div
      className={cn(
        "flex h-full min-w-0 flex-1 flex-col items-center justify-end",
        hiddenWhenNarrow && "@max-xl:hidden",
      )}
    >
      <span
        title={`${title}: ${formatHealthValue(metric.key, point.value)}`}
        className={cn(
          // relative: paints the bar over the dashed target line, which would cross its value.
          "relative block min-h-1.5 w-full max-w-10 rounded-t-lg rounded-b-sm",
          point.value === null && "bg-muted text-muted-foreground",
          point.value !== null && (met ? "bg-chart-brand" : MISS_BAR[metric.level]),
        )}
        style={{ height: `${(((point.value ?? 0) / ceiling) * BAR_ROOM * 100).toFixed(1)}%` }}
      />
    </div>
  );
}

function WeeklyTarget({ percent }: { percent: number }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-foreground/30"
      style={{ bottom: `${percent}%` }}
    />
  );
}

function WeeklyBars({
  metric,
  report,
}: {
  metric: SupportHealthMetric;
  report: SupportPerformanceReport;
}) {
  const points = report.series.slice(-BARS_SHOWN).map((point) => ({
    start: point.start,
    value: healthSeriesValue(point, metric.key),
  }));
  const ceiling = ceilingOf(
    metric,
    points.flatMap((point) => (point.value === null ? [] : [point.value])),
  );
  const markPercent = (metric.target / ceiling) * BAR_ROOM * 100;
  return (
    <figure
      aria-label={`${HEALTH_METRIC_LABELS[metric.key]} por período, com a meta`}
      className="@container flex min-w-0 flex-1 flex-col gap-2"
    >
      <div className="relative flex min-h-28 flex-1 items-end gap-3 shadow-[inset_0_-1px_0_var(--border)]">
        <WeeklyTarget percent={markPercent} />
        {points.map((point, index) => (
          <WeeklyBar
            key={point.start}
            metric={metric}
            point={point}
            ceiling={ceiling}
            title={bucketTitle(point.start, report.bucket)}
            hiddenWhenNarrow={index < points.length - BARS_WHEN_NARROW}
          />
        ))}
      </div>
      <div className="flex gap-3">
        {points.map((point, index) => (
          <span
            key={point.start}
            className={cn(
              "min-w-0 flex-1 text-center text-xs text-muted-foreground tabular-nums",
              index < points.length - BARS_WHEN_NARROW && "@max-xl:hidden",
            )}
          >
            {bucketLabel(point.start, report.bucket)}
          </span>
        ))}
      </div>
    </figure>
  );
}

function StarRows({ report }: { report: SupportPerformanceReport }) {
  const counts = report.health.ratingCounts;
  const total = counts.reduce((sum, amount) => sum + amount, 0);
  const rows = counts.map((amount, index) => ({ stars: index + 1, amount })).toReversed();
  return (
    <div className="flex flex-1 flex-col gap-3">
      <p className="flex items-baseline gap-2">
        <span className="text-3xl font-semibold tracking-tight tabular-nums">
          {formatHealthValue("rating", report.overview.rating.value)}
        </span>
        <Icon
          icon={StarIcon}
          weight="solid"
          className="size-5 self-center text-amber-500"
          aria-hidden="true"
        />
        <span className="text-sm text-muted-foreground tabular-nums">
          / 5 · {count.format(total)} {total === 1 ? "avaliação" : "avaliações"}
        </span>
      </p>
      <ul className="flex flex-1 flex-col justify-around gap-1.5" aria-label="Notas por estrelas">
        {rows.map((row) => (
          <li
            key={row.stars}
            className="flex items-center gap-2.5 text-xs text-muted-foreground tabular-nums"
          >
            <span className="flex w-7 items-center gap-0.5">
              {row.stars}
              <Icon
                icon={StarIcon}
                weight="solid"
                className="size-3 text-amber-500"
                aria-hidden="true"
              />
            </span>
            <span className="h-1.5 flex-1 rounded-full bg-muted" aria-hidden="true">
              <span
                className={cn(
                  "block h-full rounded-full",
                  row.stars <= 3 ? "bg-amber-500" : "bg-chart-brand",
                )}
                style={{ width: total === 0 ? 0 : `${Math.round((row.amount / total) * 100)}%` }}
              />
            </span>
            <span className="w-8 text-right">{count.format(row.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DrillRow({
  item,
  names,
  valueClass,
}: {
  item: HealthDrillItem;
  names: ReadonlyMap<string, string>;
  valueClass: string;
}) {
  const agent = item.agentId === null ? undefined : names.get(item.agentId);
  return (
    <li>
      <Link
        to="/admin/chamados/$ticketId"
        params={{ ticketId: item.ticketId }}
        className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-2 py-2.5 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{subjectFullLabel(item)}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {agent === undefined ? null : `${agent} · `}
            <SmartDate date={new Date(item.at)} />
          </span>
        </span>
        <span className={cn("shrink-0 text-footnote font-semibold tabular-nums", valueClass)}>
          {drillDetailText(item.detail)}
        </span>
      </Link>
    </li>
  );
}

function DrillTickets({
  metric,
  report,
}: {
  metric: SupportHealthMetric;
  report: SupportPerformanceReport;
}) {
  const names = new Map(report.team.map((agent) => [agent.id, agent.name]));
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h3 className="mb-1 text-footnote font-medium text-muted-foreground">
        {DRILL_DOWN_CAPTIONS[metric.key]}
      </h3>
      {metric.drillDown.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {DRILL_DOWN_EMPTY[metric.key]}
        </p>
      ) : (
        <ul className="-mx-2 space-y-0.5">
          {metric.drillDown.slice(0, CASES_SHOWN).map((item) => (
            <DrillRow
              key={`${item.ticketId}-${item.at}`}
              item={item}
              names={names}
              valueClass={LEVEL_TEXT[metric.level]}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Only the late queue has a filter of its own; the others say how many more there are. */
function QueueLink({ metric }: { metric: SupportHealthMetric }) {
  if (metric.key === "overdue_now" && metric.drillDownTotal > 0) {
    return (
      <Link
        to="/admin/chamados"
        search={{ queue: "overdue" }}
        className={buttonVariants({ variant: "secondary" })}
      >
        Ver os {count.format(metric.drillDownTotal)} na fila
        <Icon icon={SeeAllIcon} className="size-3.5" weight="bold" aria-hidden="true" />
      </Link>
    );
  }
  const hidden = metric.drillDownTotal - Math.min(metric.drillDown.length, CASES_SHOWN);
  if (hidden <= 0) {
    return null;
  }
  return (
    <span className="text-xs text-muted-foreground">Mais {count.format(hidden)} no período</span>
  );
}

const CHART_WORDS: Record<HealthMetricKey, string> = {
  on_time: "por dia",
  overdue_now: "por tempo de espera",
  no_reopen: "por dia",
  rating: "por estrelas",
};

/** The picture each target is read by: stars, the late tickets now, or the target day by day. */
function DrawerChart({
  metric,
  report,
}: {
  metric: SupportHealthMetric;
  report: SupportPerformanceReport;
}) {
  if (metric.key === "rating") {
    return <StarRows report={report} />;
  }
  if (metric.key === "overdue_now") {
    return <LateWaitBars report={report} />;
  }
  return <WeeklyBars metric={metric} report={report} />;
}

/**
 * The picked target's drawer, opened under its card: the target day by day on the left, the worst
 * cases on the right. Lives inside the health card so it reads as part of the card clicked.
 */
export function HealthDrillDown({
  metric,
  report,
}: {
  metric: SupportHealthMetric;
  report: SupportPerformanceReport;
}) {
  return (
    <section aria-labelledby="health-drill-down-title" className="support-drawer scroll-mt-24">
      <div className="flex min-w-0 flex-col gap-3">
        <p className="text-footnote text-muted-foreground">
          <span id="health-drill-down-title" className="font-medium text-foreground">
            {HEALTH_METRIC_LABELS[metric.key]}
          </span>
          {metric.key === "rating"
            ? null
            : ` · ${CHART_WORDS[metric.key]} · ${healthTargetShort(metric)}`}
          {" · "}
          <span className={cn("font-medium", LEVEL_TEXT[metric.level])}>
            {healthForecast(metric)}
          </span>
        </p>
        <DrawerChart metric={metric} report={report} />
      </div>
      <div className="min-w-0 space-y-2">
        <DrillTickets metric={metric} report={report} />
        <QueueLink metric={metric} />
      </div>
    </section>
  );
}
