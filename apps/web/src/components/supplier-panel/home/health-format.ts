import type { StatusTone } from "@/components/data/tone-status";
import type {
  HealthLevel,
  HealthMetric,
  HealthMetricDefinition,
  SupplierHealth,
} from "@sellbridge/shared/supplier-panel-health";

/** How the thermometer's numbers read: shares with one decimal, stars with one decimal. */
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const stars = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const points = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

export function formatHealthValue(
  definition: HealthMetricDefinition,
  value: number | null,
): string {
  if (value === null) {
    return "Sem dados";
  }
  return definition.unit === "stars" ? stars.format(value) : percent.format(value);
}

/**
 * The value on the home's strip. Too few orders to judge still shows what happened, in neutral
 * color; with none at all, a zero that cannot read as a bad result: "0%" for what went wrong,
 * a count for the on-time shares and the stars, never "0%" of orders on time.
 */
export function homeMetricValue(metric: HealthMetric): string {
  if (metric.value !== null) {
    return formatHealthValue(metric.definition, metric.value);
  }
  // Words, not a zero: a share with nothing to measure must not read as nothing done on time.
  if (metric.definition.unit === "stars") {
    return "Sem avaliações";
  }
  if (metric.definition.direction === "lower_is_better") {
    return percent.format(0);
  }
  return "Sem pedidos";
}

/** What the metric measures and its goal, so the number reads without opening Desempenho. */
export function metricHint(metric: HealthMetric): string {
  const { definition } = metric;
  const goal = formatHealthValue(definition, definition.target);
  const sentences: Record<HealthMetric["key"], string> = {
    accept_on_time: `Pedidos aceitos antes do prazo; a meta é ${goal} ou mais`,
    dispatch_on_time: `Pedidos despachados antes do prazo; a meta é ${goal} ou mais`,
    supplier_cancellations: `Pedidos que você cancelou; a meta é até ${goal}`,
    supplier_returns: `Pedidos entregues que o comprador devolveu; a meta é até ${goal}. Também pesa na sua nota pública`,
    average_rating: `Média das notas dos revendedores; a meta é ${goal} ou mais`,
  };
  return sentences[metric.key];
}

/** The line beside each value: "meta ≥ 90%", "meta ≤ 2%", "meta ≥ 4,0". */
export function formatHealthTarget(definition: HealthMetricDefinition): string {
  const sign = definition.direction === "higher_is_better" ? "≥" : "≤";
  return `meta ${sign} ${formatHealthValue(definition, definition.target)}`;
}

/** The goal under each value on the home, in words: "meta 90% ou mais", "meta até 2%". */
export function metricGoalLabel(definition: HealthMetricDefinition): string {
  const goal = formatHealthValue(definition, definition.target);
  return definition.direction === "higher_is_better" ? `meta ${goal} ou mais` : `meta até ${goal}`;
}

export const HEALTH_LEVEL_TONES: Record<HealthLevel, StatusTone> = {
  green: "success",
  yellow: "warning",
  red: "danger",
  insufficient: "muted",
};

/** Segment colors of the three-step thermometer, from red to green. */
export const HEALTH_SEGMENT_CLASSES: Record<Exclude<HealthLevel, "insufficient">, string> = {
  red: "bg-red-500",
  yellow: "bg-amber-400",
  green: "bg-emerald-500",
};

export interface HealthDelta {
  /** Arrow direction: "up" always means better, so the color follows the meaning. */
  direction: "up" | "down" | "flat";
  label: string;
}

/**
 * The change against the previous 60 days, as an unsigned amount ("2,5 p.p.", "0,3 estrela").
 * For cancellations a drop is good news, so the arrow follows better or worse, not the sign.
 */
export function healthDelta(metric: HealthMetric): HealthDelta | null {
  if (metric.trend === null || metric.previousValue === null || metric.value === null) {
    return null;
  }
  const difference = Math.abs(metric.value - metric.previousValue);
  // In Portuguese a quantity under two takes the singular: "0,5 estrela".
  const label =
    metric.definition.unit === "stars"
      ? `${stars.format(difference)} ${difference < 2 ? "estrela" : "estrelas"}`
      : `${points.format(difference * 100)} p.p.`;
  // The badge already says "estável" to screen readers, so a flat move shows its small amount.
  if (metric.trend === "flat") {
    return { direction: "flat", label };
  }
  return { direction: metric.trend === "better" ? "up" : "down", label };
}

/** What the sample says when it is too small: never a red number from three orders. */
export function sampleNote(metric: HealthMetric): string {
  const noun = metric.definition.unit === "stars" ? "avaliações" : "pedidos";
  return `${metric.sample} de ${metric.definition.minSample} ${noun} para medir`;
}

/** The level's sentence in its color: amber or red only when something is off target. */
export const LEVEL_TEXT_CLASSES: Record<HealthLevel, string> = {
  green: "text-foreground",
  yellow: "text-amber-700 dark:text-amber-300",
  red: "text-destructive",
  insufficient: "text-foreground",
};

/** The account's level in words, so the dot never carries the meaning alone. */
export function levelSentence(health: SupplierHealth): string {
  const sentences: Record<Exclude<HealthLevel, "insufficient">, string> = {
    green: "Desempenho dentro da meta",
    yellow: "Desempenho com métrica fora da meta",
    red: "Desempenho em vermelho",
  };
  if (health.level !== "insufficient") {
    return sentences[health.level];
  }
  const [first] = health.metrics;
  const minimum = first?.definition.minSample ?? 0;
  return `Desempenho conta a partir do ${minimum}º pedido`;
}
