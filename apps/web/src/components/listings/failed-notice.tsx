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
    <div className="rounded-lg bg-destructive/6 px-2.5 py-2 dark:bg-destructive/12">
      <p className="flex items-start gap-1.5 text-xs font-semibold text-destructive">
        <Icon icon={DangerCircleIcon} className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        <span className="text-pretty">{label}</span>
      </p>
      <p className="mt-0.5 text-xs sm:pl-5 text-pretty wrap-anywhere whitespace-pre-line text-muted-foreground">
        {reason}
      </p>
      {children === undefined ? null : <div className="mt-2">{children}</div>}
    </div>
  );
}
