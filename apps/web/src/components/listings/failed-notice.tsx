import type { ReactNode } from "react";
import { DangerCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";

/**
 * A refused listing as one block: what happened, the marketplace's reason written under it (behind
 * a tooltip almost nobody found it on a phone) and, inside the same block, the way to fix it.
 */
export function FailedNotice({
  label,
  reason,
  children,
}: {
  label: string;
  reason: string;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-destructive/15 bg-destructive/6 p-2.5 sm:p-3 dark:bg-destructive/12">
      <p className="flex items-start gap-2 text-xs font-semibold text-destructive">
        <Icon icon={DangerCircleIcon} className="mt-px size-4 shrink-0" aria-hidden="true" />
        <span className="text-pretty">{label}</span>
      </p>
      <p className="mt-1 text-xs sm:pl-6 text-pretty wrap-anywhere text-muted-foreground">
        {reason}
      </p>
      {children === undefined ? null : <div className="mt-2.5 sm:mt-3">{children}</div>}
    </div>
  );
}
