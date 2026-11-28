/** How long a page may stay without JavaScript before the person is told and the team is told. */
export const HYDRATION_TIMEOUT_IN_MS = 10_000;

interface CaughtScriptError {
  name: string;
  message: string;
  stack: string;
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

/** Sends the stuck page to the browser error log, which redacts the message on arrival. */
async function sendHydrationReport(
  buildId: string,
  timeoutInMs: number,
  caught: CaughtScriptError | null,
): Promise<void> {
  const frames = [
    ...(caught?.stack ?? "").matchAll(/\/(?:assets|src)\/[\w./-]+\.(?:[cm]?js|tsx?):\d+:\d+/g),
  ]
    .slice(0, 12)
    .map(([frame]) => frame.slice(0, 250));
  const known = caught !== null && /^[A-Za-z]*Error$/.test(caught.name);
  const report = {
    id: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    buildId,
    route: hydrationReportRoute(window.location.pathname),
    name: known ? caught.name : "HydrationTimeoutError",
    message: (caught === null
      ? `Page not interactive after ${timeoutInMs} ms and no script error was caught`
      : `Page not interactive after ${timeoutInMs} ms: ${caught.message}`
    ).slice(0, 1000),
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

/** The reload notice; it leaves on its own if React takes over the page later. */
function showHydrationNotice(): void {
  const root = document.documentElement;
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
  const observer = new MutationObserver(() => {
    if (root.dataset.hydrated !== "true") return;
    notice.remove();
    observer.disconnect();
  });
  observer.observe(root, { attributes: true, attributeFilter: ["data-hydrated"] });
}

/**
 * A page whose scripts never start still looks complete and its links work, but no button,
 * select or form answers. After the timeout, if React has not marked the page as hydrated, it
 * reports the first script error and shows the reload notice.
 */
function installHydrationWatchdog(buildId: string, timeoutInMs: number): void {
  let caught: CaughtScriptError | null = null;
  window.addEventListener(
    "error",
    (event) => {
      if (caught === null && event.error instanceof Error) {
        caught = {
          name: event.error.name,
          message: event.error.message,
          stack: event.error.stack ?? "",
        };
      }
    },
    true,
  );
  window.setTimeout(() => {
    if (document.documentElement.dataset.hydrated === "true") return;
    void sendHydrationReport(buildId, timeoutInMs, caught);
    showHydrationNotice();
  }, timeoutInMs);
}

/** The inline script for the document head; `buildId` goes into the report like other errors. */
export function hydrationWatchdogScript(buildId: string): string {
  const helpers = [hydrationReportRoute, sendHydrationReport, showHydrationNotice]
    .map((helper) => helper.toString())
    .join("\n");
  const start = `(${installHydrationWatchdog.toString()})(${JSON.stringify(buildId)}, ${HYDRATION_TIMEOUT_IN_MS});`;
  return `(function () {\n${helpers}\n${start}\n})();`;
}
