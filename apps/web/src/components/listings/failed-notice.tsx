import { DangerCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";

/**
 * A refused listing as a short notice with the marketplace's reason written under it: hidden
 * behind a tooltip, almost nobody found the reason on a phone.
 */
export function FailedNotice({ label, reason }: { label: string; reason: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-destructive/10 px-3 py-2 text-xs">
      <span className="flex items-center gap-1.5 font-medium text-destructive">
        <Icon icon={DangerCircleIcon} className="size-4 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
      <p className="text-pretty wrap-anywhere text-foreground/80">{reason}</p>
    </div>
  );
}
