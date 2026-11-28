import { CheckIcon } from "@/components/icons/solar";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/lib/utils";

/** One numbered step of a first-steps guide; the supplier home's guide uses it too (item 38). */
export function StepCard({
  title,
  description,
  estimatedMinutes,
  index,
  state,
  action,
  compact = false,
}: {
  title: string;
  description: string;
  /** Shown while the step is not done; left out where there is no estimate. */
  estimatedMinutes?: number;
  index: number;
  state: "done" | "next" | "later";
  action: ReactNode;
  /** Tighter spacing, for the reseller's dashboard guide that sits above the numbers. */
  compact?: boolean;
}) {
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col rounded-2xl",
        compact ? "gap-3 p-4" : "gap-4 p-5",
        state === "next" ? "bg-muted ring-1 ring-brand/60" : "bg-muted/50",
      )}
    >
      <span
        className={cn(
          "flex items-center justify-center rounded-full text-sm font-semibold",
          compact ? "size-8" : "size-9",
          state === "done"
            ? "bg-brand text-primary-foreground"
            : "bg-background text-muted-foreground",
        )}
      >
        {state === "done" ? (
          <>
            <Icon icon={CheckIcon} weight="bold" className="size-4" aria-hidden="true" />
            <span className="sr-only">Concluído</span>
          </>
        ) : (
          index + 1
        )}
      </span>
      <div className="flex-1 space-y-1">
        <p className={cn("font-medium", state === "done" && "text-muted-foreground")}>{title}</p>
        {state === "done" || estimatedMinutes === undefined ? null : (
          <p className="text-caption text-muted-foreground tabular-nums">~{estimatedMinutes} min</p>
        )}
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </li>
  );
}
