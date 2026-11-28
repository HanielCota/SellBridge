import { Icon } from "@/components/icons/icon";
import { ArrowDown02Icon, ArrowRight02Icon, ArrowUp02Icon } from "@hugeicons/core-free-icons";
import { formatPercentChange, trendOf } from "@/features/reports/dashboard-insights";
import type { TrendTagParts, TrendTone } from "@/features/reports/trend-tone";
import { cn } from "@/lib/utils";

const wholeNumber = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

/**
 * What a money figure shows. The sign follows the shown amount: −R$ 0,40 keeps it, but
 * −40 centavos shown in whole reais is "R$ 0", never "−R$ 0".
 */
export function moneyFigureParts(cents: number, withCents: boolean) {
  const absolute = Math.abs(cents);
  const whole = withCents ? Math.trunc(absolute / 100) : Math.round(absolute / 100);
  const shownZero = withCents ? absolute === 0 : whole === 0;
  return { sign: cents < 0 && !shownZero ? "−" : "", whole, absolute };
}

/**
 * Large figure with the currency raised beside it, like "R$ 9.444". With `withCents` the
 * cents trail in a quieter size ("R$ 3.776,98"), for screens where the exact amount matters.
 */
export function MoneyFigure({
  cents,
  withCents = false,
  className,
}: {
  cents: number;
  withCents?: boolean;
  className?: string;
}) {
  const { sign, whole, absolute } = moneyFigureParts(cents, withCents);
  return (
    <span className={cn("inline-flex items-start gap-1 font-semibold tracking-tight", className)}>
      <span className="mt-[0.2em] text-[0.38em] font-medium tracking-normal text-muted-foreground">
        R$
      </span>
      <span>
        {sign}
        {wholeNumber.format(whole)}
        {withCents ? (
          <span className="text-[0.5em] tracking-normal text-muted-foreground">
            ,{String(absolute % 100).padStart(2, "0")}
          </span>
        ) : null}
      </span>
    </span>
  );
}

const SPOKEN_DIRECTION = { up: "alta de", down: "queda de", flat: "estável," } as const;

/**
 * Change against the previous period as a short badge: arrow, percent and, optionally, what it
 * compares to. Rising reads in the brand color and falling in red, always with the arrow, so the
 * direction never depends on color alone.
 */
export function TrendBadge({
  current,
  previous,
  suffix,
  className,
}: {
  current: number | null;
  previous: number | null;
  suffix?: string;
  className?: string;
}) {
  const trend = trendOf(current, previous);
  if (trend === null) {
    return null;
  }
  // The arrow already says the direction, so the number goes without a sign.
  const label = trend.isOffScale
    ? "mais de 10×"
    : formatPercentChange(trend.percent).replace("+", "");
  return (
    <DeltaBadge direction={trend.direction} label={label} suffix={suffix} className={className} />
  );
}

const DIRECTION_ICONS = {
  up: ArrowUp02Icon,
  down: ArrowDown02Icon,
  flat: ArrowRight02Icon,
} as const;

/** Arrow plus an unsigned amount ("↑ 20%", "↓ 3 p.p."), colored by direction. */
export function DeltaBadge({
  direction,
  label,
  suffix,
  className,
}: {
  direction: "up" | "down" | "flat";
  label: string;
  suffix?: string | undefined;
  className?: string | undefined;
}) {
  const shownIcon = DIRECTION_ICONS[direction];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs font-medium tabular-nums",
        direction === "up" && "text-brand-text",
        direction === "down" && "text-destructive",
        direction === "flat" && "text-muted-foreground",
        className,
      )}
    >
      <Icon icon={shownIcon} className="size-3" weight="bold" aria-hidden="true" />
      <span className="sr-only">{SPOKEN_DIRECTION[direction]}</span>
      {label}
      {suffix ? <span className="font-normal text-muted-foreground">{suffix}</span> : null}
    </span>
  );
}

const TAG_TONES: Record<TrendTone, string> = {
  good: "bg-trend-good-fill text-trend-good-ink",
  bad: "bg-trend-bad-fill text-trend-bad-ink",
  neutral: "bg-muted text-muted-foreground",
};

/**
 * Change against the previous period as a small tinted tag: arrow, word and percent ("↑ Subiu
 * 19%"). Green for good news and red for bad, by the metric's polarity, so more cancellations read
 * red even though the arrow points up. Inside a sentence that already says "subiu", `withWord`
 * off leaves the arrow and the percent.
 */
export function TrendTag({
  parts,
  suffix,
  withWord = true,
  className,
}: {
  parts: TrendTagParts | null;
  suffix?: string;
  withWord?: boolean;
  /** Sizes the tag itself, e.g. to the sentence it sits in. */
  className?: string;
}) {
  if (parts === null) {
    return null;
  }
  const shownIcon = DIRECTION_ICONS[parts.direction];
  const text = [withWord ? parts.word : "", parts.amount].filter((part) => part !== "").join(" ");
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 align-baseline">
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs leading-4 font-semibold whitespace-nowrap tabular-nums",
          TAG_TONES[parts.tone],
          className,
        )}
      >
        <Icon icon={shownIcon} className="size-3.5" weight="bold" aria-hidden="true" />
        {text}
        {parts.spoken === undefined ? null : <span className="sr-only"> ({parts.spoken})</span>}
      </span>
      {suffix === undefined ? null : (
        <span className="text-xs text-muted-foreground">{suffix}</span>
      )}
    </span>
  );
}

const SPARKLINE_TONES: Record<TrendTone, string> = {
  good: "text-trend-good",
  bad: "text-trend-bad",
  neutral: "text-muted-foreground",
};

/** Room inside the sparkline's box for the end dot (radius 3 plus its ring), so nothing is cut. */
const INSET = 5;

/** Tiny trend line for a tile: shape only, no axes; the last value is marked. */
export function Sparkline({
  values,
  tone,
  className,
}: {
  values: readonly number[];
  /** Colors the line like its tile's change; without one it keeps the brand color. */
  tone?: TrendTone | undefined;
  className?: string;
}) {
  if (values.length < 2) {
    return null;
  }
  const width = 96;
  const height = 32;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const coordinates = values.map((value, index) => ({
    left: (index / (values.length - 1)) * (width - INSET * 2) + INSET,
    top: height - INSET - ((value - min) / span) * (height - INSET * 2),
  }));
  const path = coordinates
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.left},${point.top}`)
    .join(" ");
  const last = coordinates.at(-1);
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={cn(
        "h-8 w-24 shrink-0",
        tone === undefined ? "text-chart-brand" : SPARKLINE_TONES[tone],
        className,
      )}
      aria-hidden="true"
    >
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {last ? (
        <circle
          cx={last.left}
          cy={last.top}
          r={3}
          fill="currentColor"
          stroke="var(--card)"
          strokeWidth={2}
        />
      ) : null}
    </svg>
  );
}
