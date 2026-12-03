import { reportRouteError } from "@/lib/report-route-error";
import { isSignedOutError } from "./signed-out-error";

/**
 * After one recheck, how long another refusal is left to the screen that got it. The app layout
 * and the server functions read the session by the same rules, so a recheck that finds the tab
 * still signed in is rare; this keeps such a case from reloading the page over and over.
 */
const RECHECK_COOLDOWN_IN_MS = 30_000;

export interface SignedOutRecheckOptions {
  /** Asks the server again who is signed in; the app layout sends a signed-out tab to the login. */
  readonly recheckSession: () => Promise<void>;
  readonly now?: () => number;
}

/**
 * `onError` for every query and mutation. A session that ended while the page was open used to
 * leave every card of the screen failing on its own (and polling on): the first refusal now
 * makes the tab ask who is signed in, once for the whole burst, and the layout's guard opens the
 * login with the way back to this page.
 */
export function createSignedOutRecheck(options: SignedOutRecheckOptions): (error: unknown) => void {
  const now = options.now ?? Date.now;
  let lastRecheckAt = Number.NEGATIVE_INFINITY;

  async function recheck(): Promise<void> {
    try {
      await options.recheckSession();
    } catch (error) {
      await reportRouteError(error, "session-recheck");
    }
  }

  return (error) => {
    if (!isSignedOutError(error)) {
      return;
    }
    const startedAt = now();
    if (startedAt - lastRecheckAt < RECHECK_COOLDOWN_IN_MS) {
      return;
    }
    lastRecheckAt = startedAt;
    void recheck();
  };
}
