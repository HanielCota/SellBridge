import { describe, expect, it, vi } from "vitest";
import { createWebhookEndpoint } from "./webhooks.server";
import { apiRouteHandler } from "../run-endpoint.server";
import { admitCaller } from "../request-steps.server";
import { type finishIdempotentRequest, startIdempotentRequest } from "../idempotency.server";

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({ environment: {} }));
vi.mock("../webhooks.server", () => ({}));
vi.mock("../idempotency.server", () => ({
  startIdempotentRequest: vi.fn<typeof startIdempotentRequest>(),
  finishIdempotentRequest: vi.fn<typeof finishIdempotentRequest>(),
}));
vi.mock("../request-steps.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../request-steps.server")>();
  return { ...actual, admitCaller: vi.fn<typeof admitCaller>() };
});

describe("webhook endpoint authorization", () => {
  it("checks event scopes before looking up an idempotent creation response", async () => {
    vi.mocked(admitCaller).mockResolvedValue({
      ok: true,
      value: {
        caller: { tenantId: "tenant", apiKeyId: "key", scopes: ["webhooks:manage"] },
        rateLimitHeaders: {
          "ratelimit-limit": "120",
          "ratelimit-remaining": "119",
          "ratelimit-reset": "60",
        },
      },
    });
    const request = new Request("https://app.test/api/v1/webhook-endpoints", {
      method: "POST",
      headers: { "Idempotency-Key": "webhook-registration", "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example.test/delivery", eventTypes: ["order.created"] }),
    });
    const response = await apiRouteHandler(createWebhookEndpoint)({ request, params: {} });
    expect(response.status).toBe(403);
    expect(startIdempotentRequest).not.toHaveBeenCalled();
  });
});
