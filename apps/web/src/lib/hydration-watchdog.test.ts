import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { errorReportSchema } from "./error-diagnostics";
import { HYDRATION_TIMEOUT_IN_MS, hydrationWatchdogScript } from "./hydration-watchdog";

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

function browser(pathname = "/onboarding") {
  const errorListeners: ((event: { error: unknown }) => void)[] = [];
  const timers: { run: () => void; delay: number }[] = [];
  const observers: (() => void)[] = [];
  const reload = vi.fn<() => void>();
  const fetch = vi.fn<(url: string, init: { body: string }) => Promise<unknown>>(() =>
    Promise.resolve({ ok: true }),
  );
  const root = { dataset: {} as Record<string, string> };
  const body = element();
  const context = {
    document: { documentElement: root, body, createElement: () => element() },
    window: {
      addEventListener: (name: string, listener: (event: { error: unknown }) => void) => {
        if (name === "error") errorListeners.push(listener);
      },
      location: { pathname, reload },
      setTimeout: (run: () => void, delay: number) => timers.push({ run, delay }),
    },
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
  const sentReport = () => {
    const call = fetch.mock.calls[0];
    if (call === undefined) return null;
    return errorReportSchema.parse(JSON.parse(call[1].body));
  };
  return { root, timers, observers, errorListeners, notice, sentReport, reload, fetch };
}

describe("hydration watchdog", () => {
  it("tells the person to reload when the page never becomes interactive", () => {
    const page = browser();

    expect(page.timers[0]?.delay).toBe(HYDRATION_TIMEOUT_IN_MS);
    page.timers[0]?.run();

    const notice = page.notice();
    expect(notice?.attributes.get("role")).toBe("alert");
    expect(notice?.children[0]?.textContent).toContain("A página não terminou de carregar");
    const button = notice?.children[1];
    expect(button?.textContent).toBe("Recarregar a página");
    button?.listeners.get("click")?.();
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it("reports the stuck page with the first script error", () => {
    const page = browser("/onboarding");
    const scriptError = new TypeError("x.toSorted is not a function");
    scriptError.stack =
      "TypeError: x.toSorted is not a function\n    at f (https://app.example/assets/main-abc.js:1:200)";
    page.errorListeners[0]?.({ error: scriptError });

    page.timers[0]?.run();

    const report = page.sentReport();
    expect(report?.name).toBe("TypeError");
    expect(report?.route).toBe("/onboarding");
    expect(report?.buildId).toBe("build-1");
    expect(report?.frames).toEqual(["/assets/main-abc.js:1:200"]);
  });

  it("reports a timeout when no script error was caught, without the concrete path", () => {
    const page = browser("/pedidos/0b6f1f3e-2f0a-4d5e-9b1c-123456789abc");

    page.timers[0]?.run();

    expect(page.sentReport()?.name).toBe("HydrationTimeoutError");
    expect(page.sentReport()?.route).toBe("/pedidos");
  });

  it("does nothing when the page hydrated in time", () => {
    const page = browser();
    page.root.dataset.hydrated = "true";

    page.timers[0]?.run();

    expect(page.notice()).toBeUndefined();
    expect(page.fetch).not.toHaveBeenCalled();
  });

  it("removes the notice when hydration finishes late", () => {
    const page = browser();
    page.timers[0]?.run();

    page.root.dataset.hydrated = "true";
    page.observers[0]?.();

    expect(page.notice()?.removed).toBe(true);
  });
});
