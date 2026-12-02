/** Near the top of the page the support button always shows. */
export const LAUNCHER_ALWAYS_SHOWN_ABOVE_IN_PX = 80;
/** Scrolls shorter than this keep the button as it is, so a shaky thumb does not blink it. */
export const LAUNCHER_SCROLL_STEP_IN_PX = 8;
/** At the end of the page the button shows again: the page leaves room for it there. */
export const LAUNCHER_PAGE_END_IN_PX = 24;

export interface LauncherScroll {
  /** Where the last decision was taken; small moves add up from here. */
  readonly anchorInPx: number;
  readonly tuckedAway: boolean;
}

/**
 * Whether the support button stays out of the way after a scroll: hidden while reading down the
 * page (it would cover values and fields), back as soon as the person scrolls up, nears the top or
 * reaches the end of the page.
 * Moves add up from the last decision, since a smooth scroll arrives in many tiny steps.
 */
export function nextLauncherScroll(
  state: LauncherScroll,
  scrollInPx: number,
  maxScrollInPx: number,
): LauncherScroll {
  const atPageEnd = maxScrollInPx - scrollInPx < LAUNCHER_PAGE_END_IN_PX;
  if (scrollInPx < LAUNCHER_ALWAYS_SHOWN_ABOVE_IN_PX || atPageEnd) {
    return { anchorInPx: scrollInPx, tuckedAway: false };
  }
  const movedInPx = scrollInPx - state.anchorInPx;
  if (Math.abs(movedInPx) < LAUNCHER_SCROLL_STEP_IN_PX) return state;
  return { anchorInPx: scrollInPx, tuckedAway: movedInPx > 0 };
}
