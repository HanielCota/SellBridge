/** Near the top of the page the support button always shows. */
export const LAUNCHER_ALWAYS_SHOWN_ABOVE_IN_PX = 80;
/** Scrolls shorter than this keep the button as it is, so a shaky thumb does not blink it. */
export const LAUNCHER_SCROLL_STEP_IN_PX = 8;

export interface LauncherScroll {
  /** Where the last decision was taken; small moves add up from here. */
  readonly anchorInPx: number;
  readonly tuckedAway: boolean;
}

/**
 * Whether the support button stays out of the way after a scroll: hidden while reading down the
 * page (it would cover values and fields), back as soon as the person scrolls up or nears the top.
 * Moves add up from the last decision, since a smooth scroll arrives in many tiny steps.
 */
export function nextLauncherScroll(state: LauncherScroll, scrollInPx: number): LauncherScroll {
  if (scrollInPx < LAUNCHER_ALWAYS_SHOWN_ABOVE_IN_PX) {
    return { anchorInPx: scrollInPx, tuckedAway: false };
  }
  const movedInPx = scrollInPx - state.anchorInPx;
  if (Math.abs(movedInPx) < LAUNCHER_SCROLL_STEP_IN_PX) return state;
  return { anchorInPx: scrollInPx, tuckedAway: movedInPx > 0 };
}
