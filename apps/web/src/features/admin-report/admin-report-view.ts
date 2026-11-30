import { barAxis, positionOf, type ChartAxis } from "@/features/report-kit/chart-scale";
import type {
  ReportBarItem,
  ReportBucket,
  ReportHeatmap,
  ReportTrendPoint,
} from "@/features/report-kit/report-model";

/*
 * The support report's charts as plain rows: bar widths and heights in percent, the change
 * against the period before and the one sentence a chart leads with.
 */

export type ChangeTone = "up" | "down" | "new" | "same";

export interface TopicBar {
  label: string;
  current: number;
  previous: number;
  /** Bar widths, 0–100 of the longest bar of either period. */
  currentWidth: number;
  previousWidth: number;
  change: number;
  /** More tickets is bad news; a topic that had none before is only something new. */
  tone: ChangeTone;
}

function toneOf(current: number, previous: number): ChangeTone {
  if (current === previous) {
    return "same";
  }
  if (previous === 0) {
    return "new";
  }
  return current > previous ? "up" : "down";
}

/** "Por tema": the topics, most tickets first, each beside the period before. */
export function topicBars(items: readonly ReportBarItem[]): TopicBar[] {
  const longest = Math.max(1, ...items.flatMap((item) => [item.current, item.previous]));
  return items
    .map((item) => ({
      label: item.label,
      current: item.current,
      previous: item.previous,
      currentWidth: (item.current / longest) * 100,
      previousWidth: (item.previous / longest) * 100,
      change: item.current - item.previous,
      tone: toneOf(item.current, item.previous),
    }))
    .toSorted(
      (first, second) =>
        second.current - first.current || first.label.localeCompare(second.label, "pt-BR"),
    );
}

const SHORT_MONTHS = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
];

export interface ColumnBar {
  label: string;
  /** Null for a month without tickets: drawn hatched, never as zero. */
  value: number | null;
  /** Height, 0–100 of the axis. */
  height: number;
}

export interface ColumnChart {
  bars: ColumnBar[];
  axis: ChartAxis;
}

function shortMonth(month: string): string {
  const name = SHORT_MONTHS[Number(month.slice(5, 7)) - 1];
  if (name === undefined) {
    throw new Error(`Trend month "${month}" is not YYYY-MM`);
  }
  return name;
}

/** "Respondidos no prazo, mês a mês" on a fixed 0–100% axis, so the 90% line sits still. */
export function monthColumns(points: readonly ReportTrendPoint[]): ColumnChart {
  const axis: ChartAxis = { min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1] };
  return {
    axis,
    bars: points.map((point) => ({
      label: shortMonth(point.month),
      value: point.value,
      height: point.value === null ? 0 : positionOf(point.value, axis),
    })),
  };
}

/** The first-response times as columns, on a round axis from zero. */
export function bucketColumns(buckets: readonly ReportBucket[]): ColumnChart {
  const axis = barAxis(buckets.map((bucket) => bucket.count));
  return {
    axis,
    bars: buckets.map((bucket) => ({
      label: bucket.label,
      value: bucket.count,
      height: positionOf(bucket.count, axis),
    })),
  };
}

/** "Metade respondida em até 56 min; 9 em cada 10 em até 2 h." */
export function responseSentence(
  median: string | null,
  percentile90: string | null,
): string | null {
  if (median === null) {
    return null;
  }
  if (percentile90 === null) {
    return `Metade respondida em até ${median}.`;
  }
  return `Metade respondida em até ${median}; 9 em cada 10 em até ${percentile90}.`;
}

const LONG_WEEKDAYS: Record<string, string> = {
  Seg: "Segunda",
  Ter: "Terça",
  Qua: "Quarta",
  Qui: "Quinta",
  Sex: "Sexta",
  Sáb: "Sábado",
  Dom: "Domingo",
};

/** The busiest cell in words ("Domingo fora do horário é quando mais chega: 5 chamados."). */
export function heatmapPeak(heatmap: ReportHeatmap): string | null {
  const cells = heatmap.cells.flatMap((line, row) =>
    line.map((count, column) => ({ row, column, count })),
  );
  const best = cells.reduce<(typeof cells)[number] | null>(
    (top, cell) => (cell.count > (top?.count ?? 0) ? cell : top),
    null,
  );
  if (best === null) {
    return null;
  }
  const { row, column, count } = best;
  const dayLabel = heatmap.rowLabels[row] ?? "";
  const day = LONG_WEEKDAYS[dayLabel] ?? dayLabel;
  const band = (heatmap.columnLabels[column] ?? "").toLowerCase();
  const when = band.startsWith("fora") ? `${day} ${band}` : `${day}, das ${band}`;
  return `${when} é quando mais chega: ${count} ${count === 1 ? "chamado" : heatmap.unit}.`;
}
