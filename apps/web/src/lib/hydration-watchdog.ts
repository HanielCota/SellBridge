/** How long a visible page may stay without JavaScript before the person and the team are told. */
export const HYDRATION_TIMEOUT_IN_MS = 10_000;

/**
 * Extra waits while the page's own scripts are still downloading and nothing failed: a slow
 * connection is not a broken page, and reloading it would only start the download over.
 */
export const HYDRATION_SLOW_DOWNLOAD_WAITS = 2;

/** Name of the follow-up report sent when a page reported as stuck becomes interactive after all. */
export const HYDRATION_LATE_ERROR_NAME = "HydrationLateError";

interface CaughtScriptError {
  name: string;
  message: string;
  stack: string;
}

interface HydrationWatch {
  buildId: string;
  timeoutInMs: number;
  maxSlowDownloadWaits: number;
  caught: CaughtScriptError | null;
  failedResources: string[];
  hiddenDuringWait: boolean;
  slowDownloadWaits: number;
}

/*
 * The functions below run as one inline script in the document head, before the module scripts,
 * so each one only uses browser globals and the others below; they are joined by their source.
 */

/** The first path segment only: a report never carries a concrete order or product id. */
function hydrationReportRoute(pathname: string): string {
  const first = pathname.split("/")[1] ?? "";
  return /^[\w-]{1,60}$/.test(first) ? `/${first}` : "/";
}

/** The path of a script or stylesheet, without host or query, so a report carries no URL. */
function hydrationResourcePath(address: string): string {
  try {
    const path = new URL(address, window.location.href).pathname;
    return /^\/[\w./-]{1,150}$/.test(path) ? path : "/other";
  } catch {
    return "/other";
  }
}

/** The address of a script or stylesheet that failed to load, or null for any other error. */
function failedResourceAddress(target: EventTarget | null): string | null {
  if (target instanceof HTMLScriptElement) return target.src;
  if (target instanceof HTMLLinkElement) return target.href;
  return null;
}

/** A script error as reported; a cross-origin one arrives with a message and no Error object. */
function caughtScriptError(error: unknown, message: string): CaughtScriptError {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack ?? "" };
  }
  return { name: "ScriptError", message, stack: "" };
}

/** The page's own scripts that started downloading and have not finished yet. */
function pendingScriptCount(): number {
  const elements = document.querySelectorAll('script[src], link[rel="modulepreload"][href]');
  let pending = 0;
  for (const element of elements) {
    const address = element.getAttribute("src") ?? element.getAttribute("href") ?? "";
    const absolute = new URL(address, window.location.href).href;
    if (performance.getEntriesByName(absolute).length === 0) pending += 1;
  }
  return pending;
}

/**
 * What tells a real stuck page from a slow or sleeping one, on one line of plain words (the
 * receiver redacts quotes and URLs, so nothing here uses them).
 */
function hydrationContext(watch: HydrationWatch): string {
  const connection: unknown = Reflect.get(navigator, "connection");
  const effectiveType: unknown =
    typeof connection === "object" && connection !== null
      ? Reflect.get(connection, "effectiveType")
      : undefined;
  const network =
    typeof effectiveType === "string" && /^[\w-]{1,10}$/.test(effectiveType)
      ? effectiveType
      : "unknown";
  const failed = watch.failedResources.length === 0 ? "none" : watch.failedResources.join(",");
  return [
    `visibility=${document.visibilityState}`,
    `elapsedMs=${Math.round(performance.now())}`,
    `connection=${network}`,
    `pendingScripts=${pendingScriptCount()}`,
    `failedResources=${failed}`,
  ].join(" ");
}

/** Sends a hydration report to the browser error log, which redacts the message on arrival. */
async function sendHydrationReport(
  watch: HydrationWatch,
  name: string,
  summary: string,
): Promise<void> {
  const caught = watch.caught;
  const frames = [
    ...(caught?.stack ?? "").matchAll(/\/(?:assets|src)\/[\w./-]+\.(?:[cm]?js|tsx?):\d+:\d+/g),
  ]
    .slice(0, 12)
    .map(([frame]) => frame.slice(0, 250));
  const report = {
    id: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    buildId: watch.buildId,
    route: hydrationReportRoute(window.location.pathname),
    name,
    message: `${summary}; ${hydrationContext(watch)}`.slice(0, 1000),
    frames,
  };
  try {
    await fetch("/api/diagnostics/errors", {
      method: "POST",
      credentials: "omit",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
      keepalive: true,
    });
  } catch {
    // The notice already tells the person what to do; a lost report changes nothing for them.
  }
}

/** The reload notice for a page whose buttons do not answer. */
function showHydrationNotice(): HTMLElement {
  const notice = document.createElement("div");
  notice.setAttribute("role", "alert");
  notice.dataset.hydrationNotice = "true";
  notice.className =
    "fixed inset-x-3 bottom-3 z-[100] mx-auto flex max-w-xl flex-col gap-3 rounded-3xl border border-border bg-card p-4 text-sm text-foreground shadow-lg sm:flex-row sm:items-center";
  const text = document.createElement("p");
  text.className = "flex-1";
  text.textContent =
    "A página não terminou de carregar, por isso os botões não respondem. Recarregue para tentar de novo. Se continuar, atualize o navegador.";
  const button = document.createElement("button");
  button.type = "button";
  button.className =
    "min-h-11 shrink-0 rounded-full bg-primary px-5 font-medium text-primary-foreground outline-none focus-visible:ring-4 focus-visible:ring-ring/30";
  button.textContent = "Recarregar a página";
  button.addEventListener("click", () => window.location.reload());
  notice.append(text, button);
  document.body.append(notice);
  return notice;
}

/** Reports the stuck page, shows the notice and, if React takes over later, says so and leaves. */
function reportStuckPage(watch: HydrationWatch): void {
  const caught = watch.caught;
  const known = caught !== null && /^[A-Za-z]*Error$/.test(caught.name);
  const summary =
    caught === null
      ? `Page not interactive after ${watch.timeoutInMs} ms and no script error was caught`
      : `Page not interactive after ${watch.timeoutInMs} ms: ${caught.message}`;
  const reportedAt = performance.now();
  void sendHydrationReport(watch, known ? caught.name : "HydrationTimeoutError", summary);
  const notice = showHydrationNotice();
  const root = document.documentElement;
  const observer = new MutationObserver(() => {
    if (root.dataset.hydrated !== "true") return;
    observer.disconnect();
    notice.remove();
    const lateByInMs = Math.round(performance.now() - reportedAt);
    void sendHydrationReport(
      watch,
      // Kept in step with HYDRATION_LATE_ERROR_NAME: this function cannot read module constants.
      "HydrationLateError",
      `Page became interactive ${lateByInMs} ms after it was reported stuck`,
    );
  });
  observer.observe(root, { attributes: true, attributeFilter: ["data-hydrated"] });
}

/** What the end of a wait means for the page; reads the watch and never changes it. */
type HydrationWaitEnd = "hydrated" | "restart" | "slow-download" | "stuck";

/**
 * Time spent hidden (a background tab, a locked phone) or frozen does not count, and a page still
 * downloading its own scripts gets a little longer; only a visible page that had the whole wait
 * to start and did not is stuck.
 */
function hydrationWaitEnd(watch: HydrationWatch, armedAt: number): HydrationWaitEnd {
  if (document.documentElement.dataset.hydrated === "true") return "hydrated";
  const frozen = performance.now() - armedAt > watch.timeoutInMs * 2;
  if (document.visibilityState !== "visible" || watch.hiddenDuringWait || frozen) {
    return "restart";
  }
  const nothingFailed = watch.caught === null && watch.failedResources.length === 0;
  const canWaitLonger = watch.slowDownloadWaits < watch.maxSlowDownloadWaits;
  if (nothingFailed && canWaitLonger && pendingScriptCount() > 0) return "slow-download";
  return "stuck";
}

/**
 * A page whose scripts never start still looks complete and its links work, but no button,
 * select or form answers. When a visible page has not been marked as hydrated after the timeout,
 * it reports the first script error (or the script that failed to load) and shows the notice.
 */
function installHydrationWatchdog(
  buildId: string,
  timeoutInMs: number,
  maxSlowDownloadWaits: number,
): void {
  const watch: HydrationWatch = {
    buildId,
    timeoutInMs,
    maxSlowDownloadWaits,
    caught: null,
    failedResources: [],
    hiddenDuringWait: document.visibilityState !== "visible",
    slowDownloadWaits: 0,
  };
  window.addEventListener(
    "error",
    (event) => {
      const address = failedResourceAddress(event.target);
      if (address === null) {
        watch.caught ??= caughtScriptError(event.error, event.message);
        return;
      }
      if (watch.failedResources.length < 5) {
        watch.failedResources.push(hydrationResourcePath(address));
      }
    },
    true,
  );
  window.addEventListener("unhandledrejection", (event) => {
    if (event.reason instanceof Error) {
      watch.caught ??= caughtScriptError(event.reason, event.reason.message);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") watch.hiddenDuringWait = true;
  });
  function wait(): void {
    const armedAt = performance.now();
    window.setTimeout(() => {
      const end = hydrationWaitEnd(watch, armedAt);
      if (end === "hydrated") return;
      if (end === "stuck") {
        reportStuckPage(watch);
        return;
      }
      if (end === "slow-download") watch.slowDownloadWaits += 1;
      watch.hiddenDuringWait = document.visibilityState !== "visible";
      wait();
    }, timeoutInMs);
  }
  wait();
}

/** The inline script for the document head; `buildId` goes into the report like other errors. */
export function hydrationWatchdogScript(buildId: string): string {
  const helpers = [
    hydrationReportRoute,
    hydrationResourcePath,
    failedResourceAddress,
    caughtScriptError,
    pendingScriptCount,
    hydrationContext,
    sendHydrationReport,
    showHydrationNotice,
    reportStuckPage,
    hydrationWaitEnd,
  ]
    .map((helper) => helper.toString())
    .join("\n");
  const start = `(${installHydrationWatchdog.toString()})(${JSON.stringify(buildId)}, ${HYDRATION_TIMEOUT_IN_MS}, ${HYDRATION_SLOW_DOWNLOAD_WAITS});`;
  return `(function () {\n${helpers}\n${start}\n})();`;
}
