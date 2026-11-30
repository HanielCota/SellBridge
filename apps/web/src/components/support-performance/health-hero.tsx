import { CheckIcon, DangerTriangleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type {
  HealthLevel,
  HealthMetricKey,
  SupportHealthMetric,
  SupportPerformanceReport,
} from "@sellbridge/shared/support-performance";
import { AdminPanel } from "@/components/admin-console";
import { HintedText } from "@/components/ui/hint";
import { periodWhen } from "@/features/support/performance-format";
import {
  formatHealthValue,
  healthBar,
  HEALTH_LEVEL_LABELS,
  HEALTH_METRIC_HINTS,
  HEALTH_METRIC_LABELS,
  healthStatusWords,
  healthTargetShort,
} from "@/features/support/performance-health";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/*
 * The top of the overview: the verdict as a badge on the title and the four targets below it. Each target is
 * a button that opens its detail right below the card, so the targets are shown once.
 */

const LEVEL_TEXT: Record<HealthLevel, string> = {
  off_target: "text-destructive",
  warning: "text-amber-700 dark:text-amber-300",
  on_target: "text-brand-text",
  insufficient: "text-muted-foreground",
};

const LEVEL_FILL: Record<HealthLevel, string> = {
  off_target: "bg-destructive",
  warning: "bg-amber-500",
  on_target: "bg-chart-brand",
  insufficient: "bg-muted-foreground/30",
};

const LEVEL_BADGE: Record<HealthLevel, string> = {
  off_target: "bg-destructive/12 text-destructive",
  warning: "bg-amber-500/14 text-amber-700 dark:text-amber-300",
  on_target: "bg-chart-brand/14 text-brand-text",
  insufficient: "bg-muted text-muted-foreground",
};

const count = new Intl.NumberFormat("pt-BR");

interface HeroActions {
  onSelectMetric: (metric: HealthMetricKey) => void;
}

/** The verdict as a badge beside the card's title: the level and how many targets were met. */
function VerdictBadge({ report }: { report: SupportPerformanceReport }) {
  const { level, metrics } = report.health;
  const met = metrics.filter((metric) => metric.level === "on_target").length;
  return (
    <span
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-footnote font-semibold tabular-nums",
        LEVEL_BADGE[level],
      )}
    >
      <Icon
        icon={level === "on_target" ? CheckIcon : DangerTriangleIcon}
        className="size-3.5"
        aria-hidden="true"
      />
      {HEALTH_LEVEL_LABELS[level]} · {met} de {metrics.length} metas batidas
    </span>
  );
}

/** The value against its target: the filled part, and a tick where the target sits. */
function TargetBar({ metric }: { metric: SupportHealthMetric }) {
  const { fill, mark } = healthBar(metric);
  return (
    <span aria-hidden="true" className="relative block h-1.5 rounded-full bg-muted">
      <span
        className={cn("absolute inset-y-0 left-0 rounded-full", LEVEL_FILL[metric.level])}
        style={{ width: `${Math.round(fill * 100)}%` }}
      />
      <span
        className="absolute -inset-y-1 -ml-px w-0.5 rounded-full bg-foreground"
        style={{ left: `${Math.round(mark * 100)}%` }}
      />
    </span>
  );
}

/** "Fora do prazo agora" inside the on-time card: the same deadline, seen right now. */
function LateNowLine({ metric }: { metric: SupportHealthMetric }) {
  return (
    <span className="flex justify-between gap-2 border-t border-border pt-2 text-xs">
      <span className="text-muted-foreground">
        {HEALTH_METRIC_LABELS[metric.key]}:{" "}
        <strong className={cn("font-semibold tabular-nums", LEVEL_TEXT[metric.level])}>
          {formatHealthValue(metric.key, metric.current)}
        </strong>
      </span>
      <span className="text-muted-foreground tabular-nums">{healthTargetShort(metric)}</span>
    </span>
  );
}

function MetricButton({
  metric,
  selected,
  ratingSample,
  lateNow,
  onSelect,
}: {
  metric: SupportHealthMetric;
  selected: boolean;
  /** How many ratings the rating stands on; shown on the rating's card only. */
  ratingSample: number | undefined;
  /** The late-right-now target, shown inside the on-time card. */
  lateNow: SupportHealthMetric | undefined;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      title={HEALTH_METRIC_HINTS[metric.key]}
      className="support-metric"
    >
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className={cn("size-2 rounded-full", LEVEL_FILL[metric.level])} />
        <span className="min-w-0 flex-1 truncate text-footnote font-medium text-muted-foreground">
          {HEALTH_METRIC_LABELS[metric.key]}
        </span>
      </span>
      <span className="text-2xl font-bold tracking-tight tabular-nums">
        {formatHealthValue(metric.key, metric.current)}
        {ratingSample === undefined ? null : (
          <span className="ml-1.5 text-xs font-normal text-muted-foreground">
            · {count.format(ratingSample)} {ratingSample === 1 ? "avaliação" : "avaliações"}
          </span>
        )}
      </span>
      <TargetBar metric={metric} />
      <span className="flex justify-between gap-2 text-xs">
        <span className={cn("font-medium", LEVEL_TEXT[metric.level])}>
          {healthStatusWords(metric)}
        </span>
        <span className="text-muted-foreground tabular-nums">{healthTargetShort(metric)}</span>
      </span>
      {lateNow === undefined ? null : <LateNowLine metric={lateNow} />}
    </button>
  );
}

function MetricPicker({
  metrics,
  selected,
  ratingSample,
  onSelectMetric,
}: {
  metrics: readonly SupportHealthMetric[];
  selected: HealthMetricKey;
  ratingSample: number;
} & HeroActions) {
  const lateNow = metrics.find((metric) => metric.key === "overdue_now");
  const picked = selected === "overdue_now" ? "on_time" : selected;
  return (
    <fieldset className="support-metrics">
      <legend className="sr-only">Metas do suporte</legend>
      {metrics
        .filter((metric) => metric.key !== "overdue_now")
        .map((metric) => (
          <MetricButton
            key={metric.key}
            metric={metric}
            selected={metric.key === picked}
            ratingSample={metric.key === "rating" ? ratingSample : undefined}
            lateNow={metric.key === "on_time" ? lateNow : undefined}
            onSelect={() => onSelectMetric(metric.key)}
          />
        ))}
    </fieldset>
  );
}

/** How the support stands and its four targets, as the overview's leading card. */
export function HealthHero({
  report,
  selected,
  onSelectMetric,
  detail,
}: {
  report: SupportPerformanceReport;
  selected: HealthMetricKey;
  /** The picked target's drawer, opened under the four targets. */
  detail?: ReactNode;
} & HeroActions) {
  return (
    <AdminPanel
      label="Saúde do suporte"
      className="support-health"
      title={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <HintedText label="O pior nível entre as 4 metas" className="hinted-term">
            Saúde do suporte {periodWhen(report.period)}
          </HintedText>
          <VerdictBadge report={report} />
        </span>
      }
    >
      <MetricPicker
        metrics={report.health.metrics}
        selected={selected}
        ratingSample={report.overview.rating.sample}
        onSelectMetric={onSelectMetric}
      />
      {detail}
    </AdminPanel>
  );
}
