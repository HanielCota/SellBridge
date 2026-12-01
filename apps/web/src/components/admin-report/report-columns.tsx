import type { ColumnChart } from "@/features/admin-report/admin-report-view";
import { cn } from "@/lib/utils";

interface ReportColumnsProps {
  chart: ColumnChart;
  /** How a bar's value and an axis mark are written. */
  format: (value: number) => string;
  /** A dashed line across the plot ("meta 90%"), at this axis value. */
  target?: { value: number; label: string } | undefined;
  label: string;
}

/**
 * Thin columns on a 0-based axis, the value over each one. A month without tickets is hatched
 * instead of drawn as zero, so "nothing happened" never reads as "0% on time".
 */
function TargetLine({ target, span }: { target: { value: number; label: string }; span: number }) {
  if (span <= 0) {
    return null;
  }
  return (
    <span
      aria-hidden="true"
      className="absolute inset-x-0 border-t-2 border-dashed border-foreground/35"
      style={{ bottom: `calc((100% - 1.25rem) * ${target.value / span})` }}
    >
      <span className="absolute -top-5 left-0 bg-card px-1 text-xs text-muted-foreground">
        {target.label}
      </span>
    </span>
  );
}

export function ReportColumns({ chart, format, target, label }: ReportColumnsProps) {
  const { axis, bars } = chart;
  return (
    <figure aria-label={label} className="mt-2 grid h-52 grid-cols-[2.5rem_1fr] gap-2">
      <div
        aria-hidden="true"
        className="flex flex-col-reverse justify-between pb-6 text-right text-xs text-muted-foreground tabular-nums"
      >
        {axis.ticks.map((tick) => (
          <span key={tick} className="leading-none">
            {format(tick)}
          </span>
        ))}
      </div>
      <div className="relative mb-6 flex items-end justify-around gap-2 border-b border-border">
        {target === undefined ? null : <TargetLine target={target} span={axis.max - axis.min} />}
        {bars.map((bar) => (
          <div
            key={bar.label}
            className="relative flex h-full w-6 flex-col items-center justify-end"
          >
            <span
              className={cn(
                "mb-1 text-xs tabular-nums",
                bar.value === null || bar.value === 0 ? "text-muted-foreground" : "font-semibold",
              )}
            >
              {bar.value === null ? "—" : format(bar.value)}
            </span>
            <span
              className={cn(
                "block w-full rounded-t-md rounded-b-sm",
                bar.value === null ? "report-hatch h-3" : "bg-[var(--chart-brand)]",
              )}
              style={
                bar.value === null
                  ? undefined
                  : { height: `calc((100% - 1.25rem) * ${bar.height / 100})` }
              }
            />
            <span className="absolute -bottom-6 text-xs whitespace-nowrap text-muted-foreground">
              {bar.label}
            </span>
          </div>
        ))}
      </div>
    </figure>
  );
}
