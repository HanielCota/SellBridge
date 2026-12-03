/** How long after a swap the opened form skips its entrance motion. */
const QUIET_WINDOW_IN_MS = 1500;

let switchedAt: number | null = null;

/** The supplier swapped between the single product form and the colour and size one. */
export function markFormSwitch(now: number = Date.now()): void {
  switchedAt = now;
}

/**
 * True just after a swap: the form that opens then is the same page with other fields, so it
 * appears at once instead of entering as a new page.
 */
export function isFormSwitchFresh(now: number = Date.now()): boolean {
  return switchedAt !== null && now - switchedAt < QUIET_WINDOW_IN_MS;
}
