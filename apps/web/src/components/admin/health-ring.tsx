import { LockIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { healthLevel, type HealthLevel } from "@sellbridge/shared/customer-health";
import { cn } from "@/lib/utils";

const LEVEL_STROKE: Record<HealthLevel, string> = {
  // The 500 shades are under 3:1 on white (see tone-status); the dark theme keeps them.
  healthy: "text-emerald-600 dark:text-emerald-500",
  attention: "text-amber-600 dark:text-amber-500",
  critical: "text-destructive",
};

const SIZES = {
  sm: { box: "size-9", text: "text-caption" },
  md: { box: "size-11", text: "text-footnote" },
  lg: { box: "size-14", text: "text-subhead" },
} as const;

type RingSize = keyof typeof SIZES;

function BlockedRing({ size, className }: { size: RingSize; className?: string | undefined }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
        SIZES[size].box,
        className,
      )}
    >
      <Icon icon={LockIcon} className="size-[45%]" aria-hidden="true" />
      <span className="sr-only">Conta bloqueada, sem nota</span>
    </span>
  );
}

/**
 * A customer's health as a ring that fills up to the score. It shows the score at once (it is
 * data being read, often in a table) and, because the circle stays mounted, glides from the old
 * score to the new one when a problem is solved. A blocked account shows a lock instead: it has no score.
 */
export function HealthRing({
  score,
  size = "md",
  className,
}: {
  score: number | null;
  size?: RingSize;
  className?: string;
}) {
  if (score === null) {
    return <BlockedRing size={size} className={className} />;
  }
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center",
        SIZES[size].box,
        className,
      )}
    >
      <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx="18" cy="18" r="15.5" fill="none" strokeWidth="3" className="stroke-muted" />
        <circle
          cx="18"
          cy="18"
          r="15.5"
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - score}
          className={cn(
            "stroke-current transition-[stroke-dashoffset,color] duration-300 ease-out-strong motion-reduce:transition-none",
            LEVEL_STROKE[healthLevel(score)],
          )}
        />
      </svg>
      <span aria-hidden="true" className={cn("font-semibold tabular-nums", SIZES[size].text)}>
        {score}
      </span>
      <span className="sr-only">Nota de saúde {score} de 100</span>
    </span>
  );
}
