import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installErrorAlerts } from "./error-alerts.ts";
import { logger } from "./logger.ts";

const WEBHOOK_URL = "https://alerts.example.test/hook";

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

let uninstall: () => void = () => undefined;

function okFetch(): FetchMock {
  return vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
}

/** The JSON body of the n-th call to the mocked fetch. */
function sentBody(
  fetchMock: FetchMock,
  call = 0,
): { text: string; content: string; allowed_mentions?: unknown } {
  const init = fetchMock.mock.calls[call]?.[1];
  if (init === undefined || typeof init.body !== "string") {
    throw new Error("nenhum alerta enviado");
  }
  return JSON.parse(init.body);
}

/** Lets the fire-and-forget delivery settle. */
async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
});

afterEach(() => {
  uninstall();
  uninstall = () => undefined;
  vi.restoreAllMocks();
});

describe("error alerts", () => {
  it("stays off without a webhook URL", async () => {
    const fetchMock = okFetch();
    uninstall = installErrorAlerts({ webhookUrl: undefined, service: "web", fetch: fetchMock });
    logger.error("order.save_failed", { orderId: "o-1" });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts each error with the service and event, without personal data", async () => {
    const fetchMock = okFetch();
    uninstall = installErrorAlerts({
      webhookUrl: WEBHOOK_URL,
      service: "worker",
      fetch: fetchMock,
    });
    logger.error("order.save_failed", {
      orderId: "o-1",
      email: "maria@example.com",
      accessToken: "secret-token",
    });
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(WEBHOOK_URL);
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    const body = sentBody(fetchMock);
    expect(body.text).toContain("[SellBridge worker]");
    expect(body.text).toContain("order.save_failed");
    expect(body.text).toContain("o-1");
    expect(body.content).toBe(body.text);
    expect(body.text).not.toContain("maria@example.com");
    expect(body.text).not.toContain("secret-token");
  });

  it("posts logged text as plain text, never as a chat mention or markup", async () => {
    const fetchMock = okFetch();
    uninstall = installErrorAlerts({ webhookUrl: WEBHOOK_URL, service: "web", fetch: fetchMock });
    logger.error("order.save_failed", { note: "@everyone <!channel> <users/all> a & b" });
    await flush();

    const body = sentBody(fetchMock);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.text).not.toContain("<!channel>");
    expect(body.text).not.toContain("<users/all>");
    expect(body.text).toContain("&lt;!channel&gt;");
  });

  it("ignores warnings and info", async () => {
    const fetchMock = okFetch();
    uninstall = installErrorAlerts({ webhookUrl: WEBHOOK_URL, service: "web", fetch: fetchMock });
    logger.warn("job.failed", {});
    logger.info("worker.started", {});
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("alerts a failure from each queue, though the queues log under the same event", async () => {
    const fetchMock = okFetch();
    uninstall = installErrorAlerts({
      webhookUrl: WEBHOOK_URL,
      service: "worker",
      fetch: fetchMock,
    });

    logger.error("worker.error", { queue: "stock-sync" });
    logger.error("worker.error", { queue: "erp-invoices" });
    logger.error("worker.error", { queue: "stock-sync" });
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentBody(fetchMock, 1).text).toContain("erp-invoices");
  });

  it("keeps a long error short enough for chat webhooks", async () => {
    const fetchMock = okFetch();
    uninstall = installErrorAlerts({ webhookUrl: WEBHOOK_URL, service: "web", fetch: fetchMock });
    logger.error("big.failure", { detail: "x".repeat(10_000) });
    await flush();
    expect(sentBody(fetchMock).text.length).toBeLessThanOrEqual(1900);
  });

  it("logs a warning, never an error, when the webhook fails", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new Error("network down");
    });
    const warn = vi.spyOn(logger, "warn");
    uninstall = installErrorAlerts({ webhookUrl: WEBHOOK_URL, service: "web", fetch: fetchMock });
    expect(() => logger.error("order.save_failed", {})).not.toThrow();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("alerts.delivery_failed", expect.any(Object));
  });

  it("counts an answer other than 2xx as a failure", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("no", { status: 500 }));
    const warn = vi.spyOn(logger, "warn");
    uninstall = installErrorAlerts({ webhookUrl: WEBHOOK_URL, service: "web", fetch: fetchMock });
    logger.error("order.save_failed", {});
    await flush();
    expect(warn).toHaveBeenCalledWith(
      "alerts.delivery_failed",
      expect.objectContaining({ status: 500 }),
    );
  });
});

function storeWithoutAccess(storeId: string, reason = "sem acesso"): void {
  logger.error("store.order_check_without_access", {
    reason,
    storeConnectionId: storeId,
    queue: "order-check",
    problemKey: `order-check-access:${storeId}`,
  });
}

describe("error alerts for a failure that keeps happening", () => {
  const HOUR = 60 * 60 * 1000;
  let now = 0;

  function install(fetchMock: FetchMock): void {
    uninstall = installErrorAlerts({
      webhookUrl: WEBHOOK_URL,
      service: "worker",
      fetch: fetchMock,
      now: () => now,
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    now = Date.parse("2026-11-21T21:56:00Z");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("alerts the first failure and stays quiet on repeats within the day", async () => {
    const fetchMock = okFetch();
    install(fetchMock);

    storeWithoutAccess("store-a");
    for (let check = 1; check <= 20; check += 1) {
      now += 15 * 60 * 1000;
      storeWithoutAccess("store-a");
    }
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBody(fetchMock).text).toContain("erro: store.order_check_without_access");
  });

  it("sends one reminder a day with since when and how many times", async () => {
    const fetchMock = okFetch();
    install(fetchMock);

    storeWithoutAccess("store-a");
    for (let check = 1; check <= 96; check += 1) {
      now += 15 * 60 * 1000;
      storeWithoutAccess("store-a");
    }
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const reminder = sentBody(fetchMock, 1).text;
    expect(reminder).toContain("ainda com erro: store.order_check_without_access");
    expect(reminder).toContain("desde 21/11, 18:56");
    expect(reminder).toContain("97 vezes");
  });

  it("reports the recovery once after two quiet hours", async () => {
    const fetchMock = okFetch();
    install(fetchMock);
    storeWithoutAccess("store-a");
    now += 15 * 60 * 1000;
    storeWithoutAccess("store-a");

    now += 2 * HOUR;
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    now += 5 * HOUR;
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const recovery = sentBody(fetchMock, 1).text;
    expect(recovery).toContain("voltou a funcionar: store.order_check_without_access");
    expect(recovery).toContain("2 vezes");
  });

  it("does not report a recovery for a failure that happened only once", async () => {
    const fetchMock = okFetch();
    install(fetchMock);
    storeWithoutAccess("store-a");

    now += 3 * HOUR;
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("alerts again when the failure comes back after recovering", async () => {
    const fetchMock = okFetch();
    install(fetchMock);
    storeWithoutAccess("store-a");
    now += 15 * 60 * 1000;
    storeWithoutAccess("store-a");

    now += 3 * HOUR;
    storeWithoutAccess("store-a");
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sentBody(fetchMock, 1).text).toContain("voltou a funcionar");
    expect(sentBody(fetchMock, 2).text).toContain("erro: store.order_check_without_access");
  });

  it("alerts at once a different cause or a different store", async () => {
    const fetchMock = okFetch();
    install(fetchMock);

    storeWithoutAccess("store-a");
    storeWithoutAccess("store-a", "token recusado pelo canal");
    storeWithoutAccess("store-b");
    storeWithoutAccess("store-a");
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("holds a flood of new causes under one event to five alerts per five minutes", async () => {
    const fetchMock = okFetch();
    install(fetchMock);

    for (let store = 0; store < 8; store += 1) {
      storeWithoutAccess(`store-${"abcdefgh"[store]}`, `motivo ${"abcdefgh"[store]}`);
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(5);

    now += 5 * 60 * 1000;
    storeWithoutAccess("store-h", "motivo h");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
