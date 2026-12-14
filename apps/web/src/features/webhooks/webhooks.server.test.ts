import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  recordWebhookEvent: vi.fn<(database: unknown, input: unknown) => Promise<unknown>>(),
  enqueueWebhookEvent: vi.fn<(webhookEventId: string) => Promise<void>>(),
  verifyWebhook: vi.fn<(input: unknown) => Promise<unknown>>(),
  isKnownMarketplaceShop:
    vi.fn<(database: unknown, marketplace: string, shopId: string) => Promise<boolean>>(),
}));

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  connectors: {
    mercado_livre: { verifyWebhook: mocks.verifyWebhook },
    shopee: { verifyWebhook: mocks.verifyWebhook },
  },
  shopeeApiConfig: { webhookUrl: "https://sellbridge.test/api/webhooks/shopee" },
}));
vi.mock("@/lib/server/environment", () => ({ environment: { BETTER_AUTH_SECRET: "test-secret" } }));
vi.mock("@/lib/server/queues", async () => {
  const { createMemoryRateLimitStore } = await import("@/lib/server/auth-rate-limit");
  const store = createMemoryRateLimitStore();
  return { enqueueWebhookEvent: mocks.enqueueWebhookEvent, sharedRateLimitStore: () => store };
});
vi.mock("@sellbridge/database/repositories", () => ({
  recordWebhookEvent: mocks.recordWebhookEvent,
  isKnownMarketplaceShop: mocks.isKnownMarketplaceShop,
}));

const { handleWebhook } = await import("./webhooks.server");
const { MERCADO_LIVRE_NOTICES_PER_SHOP_PER_MINUTE } =
  await import("./mercado-livre-notice-gate.server");

function notification(): Request {
  return new Request("http://localhost/api/webhooks/mercado_livre", {
    method: "POST",
    body: JSON.stringify({ id: "evt-1" }),
  });
}

async function deliver() {
  const response = await handleWebhook(notification(), "mercado_livre");
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyWebhook.mockResolvedValue({
    valid: true,
    event: { externalEventId: "evt-1", topic: "orders", externalShopId: "shop-1", payload: {} },
  });
  mocks.enqueueWebhookEvent.mockResolvedValue(undefined);
  mocks.isKnownMarketplaceShop.mockResolvedValue(true);
});

describe("handleWebhook", () => {
  it("acknowledges a notice for a shop not ours without storing or enqueueing it", async () => {
    mocks.isKnownMarketplaceShop.mockResolvedValue(false);

    const delivered = await deliver();

    expect(delivered).toEqual({ status: 200, body: { status: "ignorado" } });
    expect(mocks.isKnownMarketplaceShop).toHaveBeenCalledWith({}, "mercado_livre", "shop-1");
    expect(mocks.recordWebhookEvent).not.toHaveBeenCalled();
    expect(mocks.enqueueWebhookEvent).not.toHaveBeenCalled();
  });

  it("drops notices above the per-shop limit while still answering 200", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({ status: "created", id: "busy-event" });
    mocks.verifyWebhook.mockResolvedValue({
      valid: true,
      event: {
        externalEventId: "evt-busy",
        topic: "orders",
        externalShopId: "busy-shop",
        payload: {},
      },
    });
    for (let call = 0; call < MERCADO_LIVRE_NOTICES_PER_SHOP_PER_MINUTE; call += 1) {
      await handleWebhook(notification(), "mercado_livre");
    }
    mocks.recordWebhookEvent.mockClear();

    const response = await handleWebhook(notification(), "mercado_livre");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "limitado" });
    expect(mocks.recordWebhookEvent).not.toHaveBeenCalled();
  });

  it("keeps counting each shop on its own", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({ status: "created", id: "calm-event" });
    mocks.verifyWebhook.mockResolvedValue({
      valid: true,
      event: {
        externalEventId: "evt-calm",
        topic: "orders",
        externalShopId: "calm-shop",
        payload: {},
      },
    });

    expect(await deliver()).toEqual({ status: 200, body: { status: "recebido" } });
  });

  it("enqueues a new event", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({ status: "created", id: "event-1" });
    expect(await deliver()).toEqual({ status: 200, body: { status: "recebido" } });
    expect(mocks.enqueueWebhookEvent).toHaveBeenCalledWith("event-1");
  });

  it("acknowledges Shopee order pushes with an empty response", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({ status: "created", id: "shopee-event" });
    mocks.verifyWebhook.mockResolvedValue({
      valid: true,
      event: { externalEventId: "shopee-1", topic: "order_status", payload: {} },
    });

    const response = await handleWebhook(
      new Request("https://sellbridge.test/api/webhooks/shopee", { method: "POST", body: "{}" }),
      "shopee",
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect(mocks.enqueueWebhookEvent).toHaveBeenCalledWith("shopee-event");
  });

  it("enqueues again a duplicate that was never processed", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({
      status: "duplicate",
      id: "event-2",
      pending: true,
    });
    expect(await deliver()).toEqual({ status: 200, body: { status: "duplicado" } });
    expect(mocks.enqueueWebhookEvent).toHaveBeenCalledWith("event-2");
  });

  it("does not enqueue a duplicate already processed", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({
      status: "duplicate",
      id: "event-3",
      pending: false,
    });
    expect(await deliver()).toEqual({ status: 200, body: { status: "duplicado" } });
    expect(mocks.enqueueWebhookEvent).not.toHaveBeenCalled();
  });

  it("answers in time when Redis hangs, leaving the stored event to the sweeper", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({ status: "created", id: "event-4" });
    mocks.enqueueWebhookEvent.mockReturnValue(new Promise(() => {}));
    const startedAt = Date.now();
    expect(await deliver()).toEqual({ status: 200, body: { status: "recebido" } });
    expect(Date.now() - startedAt).toBeLessThan(500);
  });
});

/** A chunked body: no Content-Length, so only the bytes read tell its size. */
function streamed(bytes: number): Request {
  const chunk = new Uint8Array(1024).fill(97);
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= bytes) return controller.close();
      const size = Math.min(chunk.byteLength, bytes - sent);
      controller.enqueue(chunk.subarray(0, size));
      sent += size;
    },
  });
  return new Request("http://localhost/api/webhooks/mercado_livre", {
    method: "POST",
    body,
    duplex: "half",
  } as RequestInit);
}

describe("webhook body limits", () => {
  it("reads a body of exactly 64 KB and refuses one byte more, even without Content-Length", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({ status: "created", id: "wh-1", pending: true });
    expect((await handleWebhook(streamed(64 * 1024), "mercado_livre")).status).toBe(200);
    expect((await handleWebhook(streamed(64 * 1024 + 1), "mercado_livre")).status).toBe(413);
    expect(mocks.verifyWebhook).toHaveBeenCalledTimes(1);
  });

  it("never stores a rejected body: the endpoint is public", async () => {
    mocks.verifyWebhook.mockResolvedValue({
      valid: false,
      reason: "forma inválida",
      payload: { body: "a".repeat(10_000) },
    });
    expect((await handleWebhook(notification(), "mercado_livre")).status).toBe(401);
    expect(mocks.recordWebhookEvent).not.toHaveBeenCalled();
  });

  it("drops the NUL escape that jsonb refuses", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({ status: "created", id: "wh-3", pending: true });
    mocks.verifyWebhook.mockResolvedValue({
      valid: true,
      event: {
        externalEventId: "evt-2",
        topic: "orders",
        externalShopId: "shop-1",
        payload: { note: "a\u0000b" },
      },
    });
    await handleWebhook(notification(), "mercado_livre");
    expect(mocks.recordWebhookEvent.mock.calls[0]?.[1]).toMatchObject({
      rawPayload: { note: "ab" },
    });
  });
});

describe("webhook text", () => {
  it("keeps an emoji written as an escaped UTF-16 pair", async () => {
    mocks.recordWebhookEvent.mockResolvedValue({
      status: "created",
      id: "event-10",
      pending: true,
    });
    const response = await handleWebhook(
      new Request("http://localhost/api/webhooks/mercado_livre", {
        method: "POST",
        body: String.raw`{"_id":"😀"}`,
      }),
      "mercado_livre",
    );
    expect(response.status).toBe(200);
  });

  it("refuses half of a UTF-16 pair on its own before storing anything", async () => {
    const response = await handleWebhook(
      new Request("http://localhost/api/webhooks/mercado_livre", {
        method: "POST",
        body: String.raw`{"_id":"\ud800","topic":"orders_v2"}`,
      }),
      "mercado_livre",
    );
    expect(response.status).toBe(400);
    expect(mocks.recordWebhookEvent).not.toHaveBeenCalled();
  });
});

it.each(["mock", "stripe"])(
  "rejects the retired %s endpoint before reading or recording its payload",
  async (retired) => {
    expect((await handleWebhook(notification(), retired)).status).toBe(404);
    expect(mocks.verifyWebhook).not.toHaveBeenCalled();
    expect(mocks.recordWebhookEvent).not.toHaveBeenCalled();
  },
);
