import { z } from "zod";
import { describe, expect, it, vi } from "vitest";

const CALLER = {
  developerApiKeyId: "key-1",
  createdByUserId: "dev-1",
  name: "Loja Pronta",
  prefix: "sb_dev_abcdef",
  scopes: ["accounts:link" as const],
  expiresAt: new Date("2027-01-01T00:00:00Z"),
};

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({ environment: { DEVELOPER_EMAILS: [] } }));
vi.mock("@sellbridge/database/repositories", () => ({
  recordDeveloperApiRequest: vi.fn<() => Promise<void>>(async () => undefined),
}));
vi.mock("./developer-address-limit.server", () => ({
  limitDeveloperAddress: vi.fn<() => Promise<unknown>>(async () => ({ ok: true, value: null })),
}));
vi.mock("./developer-rate-limit.server", () => ({
  enforceDeveloperRateLimit: vi.fn<() => Promise<unknown>>(async () => ({ ok: true, value: {} })),
}));
vi.mock("./developer-authenticate.server", () => ({
  authenticateDeveloperKey: vi.fn<() => Promise<unknown>>(async () => ({
    ok: true,
    value: CALLER,
  })),
  requireDeveloperScope: vi.fn<() => unknown>(() => ({ ok: true, value: null })),
}));

const { defineDeveloperParamsBodyEndpoint, developerPostRouteHandler } =
  await import("./developer-endpoint.server");
const { ApiProblemError } = await import("@/features/public-api/problem");

const echo = defineDeveloperParamsBodyEndpoint({
  method: "PUT",
  path: "/things/{thingId}",
  operationId: "putThing",
  tag: "Test",
  summary: "Test",
  scope: "accounts:link",
  params: z.object({ thingId: z.string().min(3) }),
  body: z.object({ created: z.boolean() }),
  response: z.object({ data: z.object({ thingId: z.string(), created: z.boolean() }) }),
  statusOf: (response) => (response.data.created ? 201 : 200),
  handle: async ({ params, body }) => {
    if (params.thingId === "gone") {
      throw new ApiProblemError({ status: 404, code: "subject_not_found", detail: "Sumiu." });
    }
    return { data: { thingId: params.thingId, created: body.created } };
  },
});

async function call(thingId: string, body: unknown) {
  const handler = developerPostRouteHandler(echo);
  return handler({
    request: new Request(`https://app.test/api/dev/v1/things/${thingId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
    params: { thingId },
  });
}

describe("developerPostRouteHandler", () => {
  it("passes the path parameters to the handler and answers 200 by default for PUT", async () => {
    const response = await call("abc", { created: false });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { thingId: "abc", created: false } });
  });

  it("lets the endpoint pick another success status for the answer", async () => {
    const response = await call("abc", { created: true });

    expect(response.status).toBe(201);
  });

  it("refuses invalid path parameters before running the handler", async () => {
    const response = await call("ab", { created: true });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "validation_failed" });
  });

  it("answers a handler problem with its own code", async () => {
    const response = await call("gone", { created: true });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "subject_not_found" });
  });
});
