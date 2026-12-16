import type { MouseEvent } from "react";
import { ACTION_ICONS, NAV_TAB_ICONS, type ActionIcon } from "@/components/icons/action-icons";
import { cn } from "@/lib/utils";

/** The icon and hint of the function behind a tab's route, if that area has one. */
export function navTabAction(to: string): ActionIcon | undefined {
  const name = NAV_TAB_ICONS[to];
  if (name === undefined) {
    return undefined;
  }
  return ACTION_ICONS[name];
}

/** Shared look of a header tab, whether it is a link or the profile menu's trigger. */
export function navTabClassName({
  isActive,
  paintsOwnPill,
  padding,
}: {
  isActive: boolean;
  paintsOwnPill: boolean;
  padding: string;
}): string {
  return cn(
    // Only the press scales smoothly. Fading the lit pill in crossed white text over a whitening
    // pill: for a moment the chosen item read white on white in the dark theme.
    "relative flex h-10 items-center gap-2 rounded-full text-base whitespace-nowrap transition-[scale] duration-150 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96] active:duration-100 motion-reduce:active:scale-100",
    isActive
      ? "font-medium text-selected-foreground"
      : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
    isActive && paintsOwnPill && "bg-selected",
    padding,
  );
}

function badgeColors({ isError, onActive }: { isError: boolean; onActive: boolean }): string {
  // The lit item's pill takes the other theme's color (black in light, white in dark), so its
  // tag uses the green and red that read on that color.
  if (onActive) {
    return isError
      ? "bg-red-400/20 text-red-400 ring-1 ring-red-400/40 ring-inset dark:bg-red-600/15 dark:text-red-700"
      : "bg-brand/20 text-brand ring-1 ring-brand/40 ring-inset dark:text-emerald-700";
  }
  // The tint sits over the item's hover fill, so in light the text is a shade darker for 4.5:1.
  return isError
    ? "bg-destructive/15 text-[color-mix(in_oklch,var(--destructive),black_15%)] ring-1 ring-destructive/30 ring-inset dark:text-destructive"
    : "bg-brand/15 text-[color-mix(in_oklch,var(--brand-text),black_8%)] ring-1 ring-brand/30 ring-inset dark:text-brand-text";
}

/** The menu's counter: a small tinted tag beside the item's name. */
export function countTagClassName({
  isError = false,
  onActive = false,
}: {
  isError?: boolean;
  onActive?: boolean;
}): string {
  return cn(
    "flex h-5 min-w-5 items-center justify-center rounded-md px-1.5 text-caption font-semibold tabular-nums",
    badgeColors({ isError, onActive }),
  );
}

/** Count beside a tab label; screen readers hear what it counts instead of the bare number. */
export function TabBadge({
  isError,
  count,
  description,
  onActive = false,
  className,
}: {
  isError: boolean;
  count: number;
  description: string;
  /** On the lit item's dark pill, the brand green on black was nearly invisible. */
  onActive?: boolean;
  className?: string | undefined;
}) {
  return (
    <>
      <span aria-hidden="true" className={cn(countTagClassName({ isError, onActive }), className)}>
        {count}
      </span>
      <span className="sr-only">, {description}</span>
    </>
  );
}

export function chooseOnPlainClick(event: MouseEvent<HTMLAnchorElement>, choose: () => void) {
  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
    choose();
  }
}
