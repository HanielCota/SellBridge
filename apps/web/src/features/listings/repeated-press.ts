/** Two taps closer than this are one double tap, as phones themselves count it. */
const DOUBLE_TAP_IN_MS = 500;

export interface ButtonPress {
  /** The browser's own click count: 2 on the second click of a mouse double click. */
  readonly clickCount: number;
  readonly pointerType: string | null;
  /** Milliseconds, on the clock of the browser's events. */
  readonly pressedAt: number;
}

/**
 * Whether this is the second half of a double click or double tap. An iPhone counts every tap as
 * a first click, so taps are told apart by the time between them.
 */
export function isRepeatedPress(previousAt: number | null, press: ButtonPress): boolean {
  if (press.clickCount > 1) {
    return true;
  }
  if (press.pointerType !== "touch" || previousAt === null) {
    return false;
  }
  return press.pressedAt - previousAt < DOUBLE_TAP_IN_MS;
}
