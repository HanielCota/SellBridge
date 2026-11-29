import { CheckIcon, DangerTriangleIcon, StarIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type {
  HealthLevel,
  HealthMetricKey,
  SupportHealthMetric,
  SupportPerformanceReport,
} from "@sellbridge/shared/support-performance";
import { AdminPanel } from "@/components/admin-console";
import { HintedText } from "@/components/ui/hint";
import { healthHistory } from "@/features/support/performance-actions";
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
import { cn } from "@/lib/utils";

/*
 * The top of the overview: how the support stands (the verdict, how it moved over the last
 * periods and the customers' rating) and, closing the same card, the four targets. Each target is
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

const LEVEL_ICON_SURFACE: Record<HealthLevel, string> = {
  off_target: "bg-destructive/12 text-destructive",
  warning: "bg-amber-500/14 text-amber-700 dark:text-amber-300",
  on_target: "bg-chart-brand/14 text-brand-text",
  insufficient: "bg-muted text-muted-foreground",
};

const count = new Intl.NumberFormat("pt-BR");

function LevelIcon({ level }: { level: HealthLevel }) {
  const shownIcon = level === "on_target" ? CheckIcon : DangerTriangleIcon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-14 shrink-0 place-items-center rounded-2xl",
        LEVEL_ICON_SURFACE[level],
      )}
    >
      <Icon icon={shownIcon} className="size-7" />
    </span>
  );
}

interface HeroActions {
  onSelectMetric: (metric: HealthMetricKey) => void;
}

/** The customers' rating in one line; a click opens the rating detail (by stars). */
function RatingLine({
  report,
  onSelectMetric,
}: { report: SupportPerformanceReport } & HeroActions) {
  const { rating } = report.overview;
  return (
    <button
      type="button"
      onClick={() => onSelectMetric("rating")}
      className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-footnote text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Icon icon={StarIcon} weight="solid" className="size-3.5 text-amber-500" aria-hidden="true" />
      <strong className="font-semibold text-foreground tabular-nums">
        {formatHealthValue("rating", rating.value)}
      </strong>
      <span className="tabular-nums">
        nota dos clientes · {count.format(rating.sample)}{" "}
        {rating.sample === 1 ? "avaliação" : "avaliações"}
      </span>
    </button>
  );
}

function Verdict({ report, onSelectMetric }: { report: SupportPerformanceReport } & HeroActions) {
  const { level, metrics } = report.health;
  const met = metrics.filter((metric) => metric.level === "on_target").length;
  return (
    <div className="flex min-w-0 items-center gap-4">
      <LevelIcon level={level} />
      <div className="min-w-0 space-y-0.5">
        <p className={cn("display-title text-[2rem] sm:text-[2.25rem]", LEVEL_TEXT[level])}>
          {HEALTH_LEVEL_LABELS[level]}
        </p>
        <p className="text-sm text-muted-foreground tabular-nums">
          {met} de {metrics.length} metas batidas
        </p>
        <RatingLine report={report} onSelectMetric={onSelectMetric} />
      </div>
    </div>
  );
}

/** How the level moved over the last periods: one bar per period, oldest first. */
function History({ report }: { report: SupportPerformanceReport }) {
  const history = healthHistory(report);
  return (
    <div className="w-full space-y-2 sm:w-72">
      <p className="text-xs font-medium text-muted-foreground">
        Últimos {history.steps.length} períodos
      </p>
      <ol className="grid grid-cols-5 gap-1.5">
        {history.steps.map((step) => (
          <li key={step.title} title={step.title} className="flex flex-col items-center gap-1.5">
            <span className={cn("block h-2 w-full rounded-full", LEVEL_FILL[step.level])} />
            <span className="text-caption text-muted-foreground tabular-nums">{step.label}</span>
            <span className="sr-only">{step.title}</span>
          </li>
        ))}
      </ol>
      <p
        className={cn(
          "text-xs font-medium",
          history.worse ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {history.text}
      </p>
    </div>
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

function MetricButton({
  metric,
  selected,
  onSelect,
}: {
  metric: SupportHealthMetric;
  selected: boolean;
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
      </span>
      <TargetBar metric={metric} />
      <span className="flex justify-between gap-2 text-xs">
        <span className={cn("font-medium", LEVEL_TEXT[metric.level])}>
          {healthStatusWords(metric)}
        </span>
        <span className="text-muted-foreground tabular-nums">{healthTargetShort(metric)}</span>
      </span>
    </button>
  );
}

function MetricPicker({
  metrics,
  selected,
  onSelectMetric,
}: {
  metrics: readonly SupportHealthMetric[];
  selected: HealthMetricKey;
} & HeroActions) {
  return (
    <fieldset className="support-metrics">
      <legend className="sr-only">Metas do suporte</legend>
      {metrics.map((metric) => (
        <MetricButton
          key={metric.key}
          metric={metric}
          selected={metric.key === selected}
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
}: { report: SupportPerformanceReport; selected: HealthMetricKey } & HeroActions) {
  return (
    <AdminPanel
      label="Saúde do suporte"
      className="support-health"
      title={
        <HintedText label="O pior nível entre as 4 metas" className="hinted-term">
          Saúde do suporte {periodWhen(report.period)}
        </HintedText>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-6">
        <Verdict report={report} onSelectMetric={onSelectMetric} />
        <History report={report} />
      </div>
      <MetricPicker
        metrics={report.health.metrics}
        selected={selected}
        onSelectMetric={onSelectMetric}
      />
    </AdminPanel>
  );
}
