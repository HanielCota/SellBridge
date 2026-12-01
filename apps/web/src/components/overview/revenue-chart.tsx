import { useId } from "react";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { Area, AreaChart, CartesianGrid, Line, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatMoney, renderActiveDot } from "@/components/reports/chart-frame";
import {
  formatAxisDate,
  formatTooltipDate,
  type PointGrain,
} from "@/features/reports/dashboard-metrics";

interface RevenuePoint {
  date: string;
  revenueCents: number;
}

/** One point of the chart: this period's day and the same position of the period before. */
interface PlotPoint {
  date: string;
  current: number;
  previous: number | null;
}

/** The line draws in after its card has risen; also when the period changes. */
const CHART_DRAW_DELAY_IN_MS = 250;
const CHART_DRAW_DURATION_IN_MS = 800;

interface DrawIn {
  isAnimationActive: boolean;
  animationBegin: number;
  animationDuration: number;
  animationEasing: "ease-out";
}

function drawInProps(animate: boolean): DrawIn {
  return {
    isAnimationActive: animate,
    animationBegin: CHART_DRAW_DELAY_IN_MS,
    animationDuration: CHART_DRAW_DURATION_IN_MS,
    animationEasing: "ease-out",
  };
}

const CHART_CONFIG = {
  current: { label: "Este período", color: "var(--brand)" },
  previous: { label: "Período anterior", color: "var(--muted-foreground)" },
} satisfies ChartConfig;

/** The previous period drawn under the current one, matched point by point. */
export function alignPeriods(
  current: readonly RevenuePoint[],
  previous: readonly RevenuePoint[],
): PlotPoint[] {
  return current.map((point, index) => ({
    date: point.date,
    current: point.revenueCents,
    previous: previous[index]?.revenueCents ?? null,
  }));
}

function TooltipBody({ point, grain }: { point: PlotPoint | undefined; grain: PointGrain }) {
  if (point === undefined) {
    return null;
  }
  return (
    <div className="grid min-w-36 gap-0.5 rounded-xl border border-border bg-popover px-3 py-2 text-xs shadow-lg">
      <span className="text-muted-foreground">{formatTooltipDate(point.date, grain)}</span>
      <span className="text-sm font-semibold text-foreground tabular-nums">
        {formatMoney(point.current)}
      </span>
      {point.previous === null ? null : (
        <span className="text-muted-foreground tabular-nums">
          antes: {formatMoney(point.previous)}
        </span>
      )}
    </div>
  );
}

function isPlotPoint(value: unknown): value is PlotPoint {
  return typeof value === "object" && value !== null && "date" in value && "current" in value;
}

/** Recharts fills `payload` in when it clones this element for the hovered point. */
function RevenueTooltip({
  grain,
  payload,
}: {
  grain: PointGrain;
  payload?: readonly { payload?: unknown }[];
}) {
  const first = payload?.[0]?.payload;
  return <TooltipBody point={isPlotPoint(first) ? first : undefined} grain={grain} />;
}

function RevenueGradient({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stopColor="var(--color-current)" stopOpacity={0.24} />
        <stop offset="100%" stopColor="var(--color-current)" stopOpacity={0} />
      </linearGradient>
    </defs>
  );
}

/** The revenue of the period as a soft area, with the period before dashed behind it. */
export function RevenueChart({
  points,
  previousPoints,
  grain,
}: {
  points: readonly RevenuePoint[];
  previousPoints: readonly RevenuePoint[];
  grain: PointGrain;
}) {
  const gradientId = `revenue-fill-${useId().replace(/:/g, "")}`;
  const data = alignPeriods(points, previousPoints);
  const drawIn = drawInProps(!useReducedMotion());
  return (
    <figure aria-label="Gráfico: faturamento" className="m-0">
      <ChartContainer config={CHART_CONFIG} className="aspect-auto h-56 w-full">
        <AreaChart data={data} margin={{ top: 12, right: 12, bottom: 0, left: 12 }}>
          <RevenueGradient id={gradientId} />
          <CartesianGrid vertical={false} strokeDasharray="0" stroke="var(--border)" />
          <YAxis hide domain={[0, "auto"]} />
          <XAxis
            dataKey="date"
            tickLine={false}
            axisLine={false}
            // Thinning keeps where the period starts and ends ("0h" on an hourly day).
            interval="preserveStartEnd"
            minTickGap={40}
            tickMargin={10}
            tickFormatter={(value: string) => formatAxisDate(value, grain)}
          />
          <ChartTooltip
            cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
            content={<RevenueTooltip grain={grain} />}
          />
          <Line
            type="monotone"
            dataKey="previous"
            stroke="var(--color-previous)"
            strokeOpacity={0.6}
            strokeWidth={1.5}
            strokeDasharray="3 4"
            dot={false}
            activeDot={false}
            {...drawIn}
          />
          <Area
            type="monotone"
            dataKey="current"
            stroke="var(--color-current)"
            strokeWidth={2.25}
            fill={`url(#${gradientId})`}
            activeDot={renderActiveDot("var(--color-current)", 4.5)}
            {...drawIn}
          />
        </AreaChart>
      </ChartContainer>
    </figure>
  );
}
