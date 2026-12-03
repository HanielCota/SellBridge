import { type BuildStamp, isOutdatedPage } from "./app-version";

/** Session key per served build: a page reloads by itself at most once for each deploy. */
export const STALE_BUILD_RELOAD_KEY_PREFIX = "sellbridge:stale-build-reload:";

/**
 * What a page that hit an error does about the server's build: carry on as a normal error
 * (`current`), reload by itself (`reload`), or ask the person to reload (`ask`) when it already
 * reloaded once for this build or cannot remember that it did.
 */
export type StaleBuildOutcome = "current" | "reload" | "ask";

type ReloadMemory = Pick<Storage, "getItem" | "setItem">;

/**
 * Decides, and remembers a reload before it happens, so a page that still fails after
 * reloading never reloads again for the same build: it asks instead.
 */
export function staleBuildOutcome(
  page: BuildStamp,
  served: BuildStamp | null,
  memory: ReloadMemory | null,
): StaleBuildOutcome {
  if (served === null || !isOutdatedPage(page, served)) {
    return "current";
  }
  if (memory === null) {
    return "ask";
  }
  const key = `${STALE_BUILD_RELOAD_KEY_PREFIX}${served.buildId}`;
  try {
    if (memory.getItem(key) !== null) {
      return "ask";
    }
    memory.setItem(key, new Date().toISOString());
    return "reload";
  } catch {
    // Storage that refuses to write (private mode, full quota) cannot stop a loop: ask instead.
    return "ask";
  }
}

/** The tab's session storage, or null where the browser blocks it. */
export function sessionReloadMemory(): ReloadMemory | null {
  try {
    return window.sessionStorage;
  } catch {
    // Blocked site data throws on access; the caller then asks instead of reloading.
    return null;
  }
}
