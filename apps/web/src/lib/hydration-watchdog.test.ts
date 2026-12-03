import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { errorReportSchema } from "./error-diagnostics";
import {
  HYDRATION_LATE_ERROR_NAME,
  HYDRATION_SLOW_DOWNLOAD_WAITS,
  HYDRATION_TIMEOUT_IN_MS,
  hydrationWatchdogScript,
} from "./hydration-watchdog";

interface FakeElement {
  className: string;
  textContent: string;
  type: string;
  dataset: Record<string, string>;
  attributes: Map<string, string>;
  children: FakeElement[];
  removed: boolean;
  listeners: Map<string, () => void>;
  setAttribute: (name: string, value: string) => void;
  append: (...nodes: FakeElement[]) => void;
  addEventListener: (name: string, listener: () => void) => void;
  remove: () => void;
}

function element(): FakeElement {
  const created: FakeElement = {
    className: "",
    textContent: "",
    type: "",
    dataset: {},
    attributes: new Map(),
    children: [],
    removed: false,
    listeners: new Map(),
    setAttribute: (name, value) => created.attributes.set(name, value),
    append: (...nodes) => created.children.push(...nodes),
    addEventListener: (name, listener) => created.listeners.set(name, listener),
    remove: () => {
      created.removed = true;
    },
  };
  return created;
}

class FakeScript {
  constructor(readonly src: string) {}
}
class FakeLink {
  constructor(readonly href: string) {}
}

interface BrowserOptions {
  pathname?: string;
  visibility?: "visible" | "hidden";
  pendingScripts?: string[];
}

type PageEventListener = (event: {
  error?: unknown;
  message?: string;
  target?: unknown;
  reason?: unknown;
}) => void;

function browser({
  pathname = "/onboarding",
  visibility = "visible",
  pendingScripts = [],
}: BrowserOptions = {}) {
  const errorListeners: PageEventListener[] = [];
  const rejectionListeners: PageEventListener[] = [];
  const visibilityListeners: (() => void)[] = [];
  const timers: { run: () => void; delay: number }[] = [];
  const observers: (() => void)[] = [];
  const reload = vi.fn<() => void>();
  const fetch = vi.fn<(url: string, init: { body: string }) => Promise<unknown>>(() =>
    Promise.resolve({ ok: true }),
  );
  const clock = { now: 0 };
  const root = { dataset: {} as Record<string, string> };
  const body = element();
  const document = {
    documentElement: root,
    body,
    visibilityState: visibility,
    createElement: () => element(),
    addEventListener: (name: string, listener: () => void) => {
      if (name === "visibilitychange") visibilityListeners.push(listener);
    },
    querySelectorAll: () =>
      pendingScripts.map((src) => ({
        getAttribute: (name: string) => (name === "src" ? src : null),
      })),
  };
  const window = {
    addEventListener: (name: string, listener: PageEventListener) => {
      if (name === "error") errorListeners.push(listener);
      if (name === "unhandledrejection") rejectionListeners.push(listener);
    },
    location: { pathname, href: `https://app.example${pathname}`, reload },
    setTimeout: (run: () => void, delay: number) => timers.push({ run, delay }),
  };
  const context = {
    document,
    window,
    navigator: { connection: { effectiveType: "4g" } },
    performance: { now: () => clock.now, getEntriesByName: () => [] },
    HTMLScriptElement: FakeScript,
    HTMLLinkElement: FakeLink,
    URL,
    MutationObserver: class {
      constructor(onChange: () => void) {
        observers.push(onChange);
      }
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    },
    fetch,
    crypto,
    Date,
    Error,
    JSON,
  };
  runInNewContext(hydrationWatchdogScript("build-1"), context);
  const notice = () => body.children.find((child) => child.dataset.hydrationNotice === "true");
  const sentReports = () =>
    fetch.mock.calls.map((call) => errorReportSchema.parse(JSON.parse(call[1].body)));
  const sentReport = () => sentReports()[0] ?? null;
  /** Lets the wait run out, the clock moving as much as the timer asked for. */
  const runTimer = (index: number) => {
    const timer = timers[index];
    if (timer === undefined) throw new Error(`No timer at ${index}`);
    clock.now += timer.delay;
    timer.run();
  };
  const setVisibility = (state: "visible" | "hidden") => {
    document.visibilityState = state;
    for (const listener of visibilityListeners) listener();
  };
  return {
    root,
    timers,
    clock,
    observers,
    errorListeners,
    rejectionListeners,
    notice,
    sentReport,
    sentReports,
    runTimer,
    setVisibility,
    reload,
    fetch,
  };
}

describe("hydration watchdog", () => {
  it("tells the person to reload when the page never becomes interactive", () => {
    const page = browser();

    expect(page.timers[0]?.delay).toBe(HYDRATION_TIMEOUT_IN_MS);
    page.runTimer(0);

    const notice = page.notice();
    expect(notice?.attributes.get("role")).toBe("alert");
    expect(notice?.children[0]?.textContent).toContain("A página não terminou de carregar");
    const button = notice?.children[1];
    expect(button?.textContent).toBe("Recarregar a página");
    button?.listeners.get("click")?.();
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it("reports the stuck page with the first script error", () => {
    const page = browser({ pathname: "/onboarding" });
    const scriptError = new TypeError("x.toSorted is not a function");
    scriptError.stack =
      "TypeError: x.toSorted is not a function\n    at f (https://app.example/assets/main-abc.js:1:200)";
    page.errorListeners[0]?.({ error: scriptError });

    page.runTimer(0);

    const report = page.sentReport();
    expect(report?.name).toBe("TypeError");
    expect(report?.route).toBe("/onboarding");
    expect(report?.buildId).toBe("build-1");
    expect(report?.frames).toEqual(["/assets/main-abc.js:1:200"]);
  });

  it("reports a timeout when no script error was caught, without the concrete path", () => {
    const page = browser({ pathname: "/pedidos/0b6f1f3e-2f0a-4d5e-9b1c-123456789abc" });

    page.runTimer(0);

    expect(page.sentReport()?.name).toBe("HydrationTimeoutError");
    expect(page.sentReport()?.route).toBe("/pedidos");
  });

  it("does nothing when the page hydrated in time", () => {
    const page = browser();
    page.root.dataset.hydrated = "true";

    page.runTimer(0);

    expect(page.notice()).toBeUndefined();
    expect(page.fetch).not.toHaveBeenCalled();
  });

  it("removes the notice when hydration finishes late", () => {
    const page = browser();
    page.runTimer(0);

    page.root.dataset.hydrated = "true";
    page.observers[0]?.();

    expect(page.notice()?.removed).toBe(true);
  });

  it("does not count the time a background tab spent hidden", () => {
    const page = browser({ visibility: "hidden" });

    page.runTimer(0);
    expect(page.notice()).toBeUndefined();
    page.setVisibility("visible");
    page.runTimer(1);

    expect(page.fetch).not.toHaveBeenCalled();
    page.runTimer(2);
    expect(page.notice()).toBeDefined();
    expect(page.sentReport()?.message).toContain("visibility=visible");
  });

  it("starts the wait over when the phone was locked in the middle of it", () => {
    const page = browser();
    page.setVisibility("hidden");
    page.setVisibility("visible");

    page.runTimer(0);

    expect(page.fetch).not.toHaveBeenCalled();
    page.runTimer(1);
    expect(page.fetch).toHaveBeenCalledOnce();
  });

  it("does not report a page whose timer was frozen far past the wait", () => {
    const page = browser();
    page.clock.now += HYDRATION_TIMEOUT_IN_MS * 5;

    page.runTimer(0);

    expect(page.fetch).not.toHaveBeenCalled();
    expect(page.timers).toHaveLength(2);
  });

  it("waits a little longer while its own scripts are still downloading", () => {
    const page = browser({ pendingScripts: ["/assets/main-abc.js"] });

    for (let index = 0; index < HYDRATION_SLOW_DOWNLOAD_WAITS; index += 1) {
      page.runTimer(index);
    }
    expect(page.fetch).not.toHaveBeenCalled();
    page.runTimer(HYDRATION_SLOW_DOWNLOAD_WAITS);

    expect(page.sentReport()?.message).toContain("pendingScripts=1");
    expect(page.sentReport()?.message).toContain("connection=4g");
  });

  it("reports at once, with its path, a script that failed to load", () => {
    const page = browser({ pendingScripts: ["/assets/main-abc.js"] });
    page.errorListeners[0]?.({
      target: new FakeScript("https://app.example/assets/route-old.js?v=1"),
    });

    page.runTimer(0);

    expect(page.sentReport()?.message).toContain("failedResources=/assets/route-old.js");
  });

  it("keeps a script error that came without an Error object", () => {
    const page = browser();
    page.errorListeners[0]?.({ message: "Script error." });

    page.runTimer(0);

    expect(page.sentReport()?.name).toBe("ScriptError");
  });

  it("keeps a failed dynamic import as the caught error", () => {
    const page = browser();
    page.rejectionListeners[0]?.({
      reason: new TypeError("Failed to fetch dynamically imported module"),
    });

    page.runTimer(0);

    expect(page.sentReport()?.name).toBe("TypeError");
  });

  it("tells the team when a page reported as stuck becomes interactive after all", () => {
    const page = browser();
    page.runTimer(0);
    page.clock.now += 4000;

    page.root.dataset.hydrated = "true";
    page.observers[0]?.();

    const late = page.sentReports()[1];
    expect(late?.name).toBe(HYDRATION_LATE_ERROR_NAME);
    expect(late?.message).toContain("4000 ms after it was reported stuck");
  });
});
