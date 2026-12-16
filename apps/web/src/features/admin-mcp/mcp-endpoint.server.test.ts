import type { ActiveAdminMcpKey, ProblemDetail } from "@sellbridge/database/repositories";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createMcpEndpoint, type McpEndpointDependencies } from "./mcp-endpoint.server";
import { generateMcpKeySecret } from "./mcp-key-secret.server";
import { MCP_REQUESTS_PER_MINUTE } from "./mcp-access";
import type { McpProblemSource, McpSources } from "./mcp-server.server";
import { presentProblemDetail } from "./mcp-problem-presenter";

const NOW = new Date("2026-12-13T12:00:30Z");
const ENDPOINT = "https://app.sellbridge.test/api/mcp";
const PROBLEM_ID = "3f1d2c4b-5a6e-4f70-8a9b-0c1d2e3f4a5b";

function activeKey(overrides: Partial<ActiveAdminMcpKey> = {}): ActiveAdminMcpKey {
  return {
    id: "key-1",
    prefix: "sb_mcp_abcdef",
    createdByUserId: "admin-1",
    creatorRole: "admin",
    creatorBanned: false,
    ...overrides,
  };
}

function storedProblem(): ProblemDetail {
  return {
    id: PROBLEM_ID,
    service: "worker",
    area: "orders",
    event: "order.sync_failed",
    message: "Falhou para ana@example.com em https://api.test/x?access_token=abc",
    occurrences: 3,
    firstSeenAt: new Date("2026-12-12T10:00:00Z"),
    lastSeenAt: new Date("2026-12-13T11:00:00Z"),
    resolvedAt: null,
    accountName: "Loja Teste",
    accountUserId: "user-1",
    storeName: "Shopee Teste",
    tenantId: "tenant-1",
    storeConnectionId: null,
    listingTargetId: null,
    resolvedByName: null,
    context: {
      orderId: "123",
      buyerEmail: "ana@example.com",
      accessToken: "secret-token",
      shippingAddress: { street: "Rua A, 10" },
      note: "CPF 123.456.789-09 pediu ajuda",
    },
  };
}

it("redacts sensitive text in display names without removing ordinary names", () => {
  const detail = presentProblemDetail({
    ...storedProblem(),
    accountName: "Loja Teste contato@example.com",
  });

  expect(detail.accountName).toContain("Loja Teste");
  expect(detail.accountName).not.toContain("contato@example.com");
  expect(detail.storeName).toBe("Shopee Teste");
});

function sources() {
  return {
    problems: {
      list: vi.fn<McpProblemSource["list"]>(async () => ({ problems: [], nextCursor: null })),
      get: vi.fn<McpProblemSource["get"]>(async () => presentProblemDetail(storedProblem())),
    },
    logs: vi.fn<McpSources["logs"]>(async () => ({ lines: [], nextCursor: null })),
    revenue: vi.fn<McpSources["revenue"]>(async () => ({ plans: { receivedCents: 0 } })),
    supportReport: vi.fn<McpSources["supportReport"]>(async () => ({ headlines: [] })),
    shipments: vi.fn<McpSources["shipments"]>(async () => ({ parcelsByGroup: {} })),
    marketplaces: vi.fn<McpSources["marketplaces"]>(async () => ({ marketplaces: [] })),
    reviews: vi.fn<McpSources["reviews"]>(async () => ({ reviews: 0 })),
  };
}

function dependencies(overrides: Partial<McpEndpointDependencies> = {}) {
  return {
    findKey: vi.fn<McpEndpointDependencies["findKey"]>(async () => activeKey()),
    countRequest: vi.fn<McpEndpointDependencies["countRequest"]>(async () => 1),
    touchKey: vi.fn<McpEndpointDependencies["touchKey"]>(async () => undefined),
    sources: sources(),
    allowedOriginHostnames: ["app.sellbridge.test"],
    now: () => NOW,
    ...overrides,
  };
}

function rpc(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function withKey(secret: string): Record<string, string> {
  return { authorization: `Bearer ${secret}` };
}

function toolCall(name: string, args: Record<string, unknown>) {
  return { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
}

/** The JSON-RPC answer, whether it came as plain JSON or as one server-sent event. */
async function rpcBody(response: Response): Promise<unknown> {
  const raw = await response.text();
  const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
  return JSON.parse(dataLine === undefined ? raw : dataLine.slice("data: ".length));
}

const toolResultSchema = z.object({
  result: z.object({
    content: z.array(z.object({ text: z.string() })),
    isError: z.boolean().optional(),
  }),
});

const toolListSchema = z.object({
  result: z.object({
    tools: z.array(
      z.object({
        name: z.string(),
        description: z.string().optional(),
        annotations: z.object({ readOnlyHint: z.boolean().optional() }).optional(),
      }),
    ),
  }),
});

async function toolText(response: Response): Promise<{ text: string; isError: boolean }> {
  const { result } = toolResultSchema.parse(await rpcBody(response));
  return { text: result.content[0]?.text ?? "", isError: result.isError === true };
}

describe("admin MCP endpoint refusals", () => {
  it("refuses a request without a key", async () => {
    const endpoint = createMcpEndpoint(dependencies());

    const response = await endpoint(rpc(toolCall("list_problems", {})));

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
  });

  it("refuses a key of another kind without looking it up", async () => {
    const deps = dependencies();
    const endpoint = createMcpEndpoint(deps);

    const response = await endpoint(rpc(toolCall("list_problems", {}), withKey("sb_live_abc")));

    expect(response.status).toBe(401);
    expect(deps.findKey).not.toHaveBeenCalled();
  });

  it("refuses an unknown, revoked or expired key", async () => {
    const endpoint = createMcpEndpoint(dependencies({ findKey: async () => null }));

    const response = await endpoint(
      rpc(toolCall("list_problems", {}), withKey(generateMcpKeySecret().secret)),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it.each(["agent", "supervisor", "user"])(
    "refuses a key whose creator is now a %s instead of an admin",
    async (creatorRole) => {
      const endpoint = createMcpEndpoint(
        dependencies({ findKey: async () => activeKey({ creatorRole }) }),
      );

      const response = await endpoint(
        rpc(toolCall("list_problems", {}), withKey(generateMcpKeySecret().secret)),
      );

      expect(response.status).toBe(401);
    },
  );

  it("refuses a key whose creator was blocked", async () => {
    const endpoint = createMcpEndpoint(
      dependencies({ findKey: async () => activeKey({ creatorBanned: true }) }),
    );

    const response = await endpoint(
      rpc(toolCall("list_problems", {}), withKey(generateMcpKeySecret().secret)),
    );

    expect(response.status).toBe(401);
  });

  it("answers 429 with the wait once the key passes its minute budget", async () => {
    const endpoint = createMcpEndpoint(
      dependencies({ countRequest: async () => MCP_REQUESTS_PER_MINUTE + 1 }),
    );

    const response = await endpoint(
      rpc(toolCall("list_problems", {}), withKey(generateMcpKeySecret().secret)),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("30");
  });

  it("refuses a batch of calls sent in one request", async () => {
    const deps = dependencies();
    const endpoint = createMcpEndpoint(deps);

    const response = await endpoint(
      rpc(
        [toolCall("list_problems", {}), { ...toolCall("list_problems", {}), id: 2 }],
        withKey(generateMcpKeySecret().secret),
      ),
    );

    expect(response.status).toBe(400);
    expect(deps.sources.problems.list).not.toHaveBeenCalled();
  });

  it("logs a body that is not JSON without any of its text", async () => {
    const written = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const endpoint = createMcpEndpoint(dependencies());
    const request = new Request(ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${generateMcpKeySecret().secret}`,
      },
      body: '{"cliente": ana@example.com}',
    });

    const response = await endpoint(request);

    expect(response.status).toBe(400);
    const logged = written.mock.calls.map(([line]) => String(line)).join("");
    written.mockRestore();
    expect(logged).toContain("admin_mcp.body_not_json");
    expect(logged).not.toContain("ana@exampl");
  });

  it("refuses a body over 64 KB before running any tool", async () => {
    const deps = dependencies();
    const endpoint = createMcpEndpoint(deps);

    const response = await endpoint(
      rpc(
        toolCall("list_logs", { text: "a".repeat(70 * 1024) }),
        withKey(generateMcpKeySecret().secret),
      ),
    );

    expect(response.status).toBe(413);
    expect(deps.sources.logs).not.toHaveBeenCalled();
  });

  it("refuses a browser page of another site", async () => {
    const endpoint = createMcpEndpoint(dependencies());

    const response = await endpoint(
      rpc(toolCall("list_problems", {}), {
        ...withKey(generateMcpKeySecret().secret),
        origin: "https://evil.test",
      }),
    );

    expect(response.status).toBe(403);
  });
});

describe("admin MCP tools", () => {
  it("lists every read-only tool for an admin's key", async () => {
    const endpoint = createMcpEndpoint(dependencies());

    const response = await endpoint(
      rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, withKey(generateMcpKeySecret().secret)),
    );
    const body = toolListSchema.parse(await rpcBody(response));

    expect(body.result.tools.map((tool) => tool.name).toSorted()).toEqual([
      "get_marketplace_health",
      "get_problem",
      "get_revenue",
      "get_review_summary",
      "get_shipment_counts",
      "get_support_report",
      "list_logs",
      "list_problems",
    ]);
    expect(body.result.tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("says a problem keeps the account and store names", async () => {
    const endpoint = createMcpEndpoint(dependencies());

    const response = await endpoint(
      rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, withKey(generateMcpKeySecret().secret)),
    );
    const body = toolListSchema.parse(await rpcBody(response));
    const getProblem = body.result.tools.find((tool) => tool.name === "get_problem");

    expect(getProblem?.description).toContain("account and store names");
    expect(getProblem?.description).not.toContain("without personal data");
  });

  it("passes the filters and the default page size to the problem list", async () => {
    const deps = dependencies();
    const endpoint = createMcpEndpoint(deps);

    const response = await endpoint(
      rpc(
        toolCall("list_problems", { status: "all", area: "orders" }),
        withKey(generateMcpKeySecret().secret),
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(deps.sources.problems.list).toHaveBeenCalledWith({
      status: "all",
      area: "orders",
      period: "7d",
      limit: 25,
    });
  });

  it("refuses a page bigger than 50 problems", async () => {
    const deps = dependencies();
    const endpoint = createMcpEndpoint(deps);

    const response = await endpoint(
      rpc(toolCall("list_problems", { limit: 51 }), withKey(generateMcpKeySecret().secret)),
    );

    expect((await toolText(response)).isError).toBe(true);
    expect(deps.sources.problems.list).not.toHaveBeenCalled();
  });

  it("opens a problem without e-mails, tokens, documents, addresses or query strings", async () => {
    const endpoint = createMcpEndpoint(dependencies());

    const response = await endpoint(
      rpc(
        toolCall("get_problem", { problemId: PROBLEM_ID }),
        withKey(generateMcpKeySecret().secret),
      ),
    );
    const { text, isError } = await toolText(response);

    expect(isError).toBe(false);
    expect(text).toContain("order.sync_failed");
    expect(text).toContain('"orderId": "123"');
    expect(text).not.toContain("ana@example.com");
    expect(text).not.toContain("secret-token");
    expect(text).not.toContain("access_token=abc");
    expect(text).not.toContain("123.456.789-09");
    expect(text).not.toContain("Rua A");
  });

  it("says a pruned problem no longer exists", async () => {
    const endpoint = createMcpEndpoint(
      dependencies({
        sources: {
          ...sources(),
          problems: {
            list: async () => ({ problems: [], nextCursor: null }),
            get: async () => null,
          },
        },
      }),
    );

    const response = await endpoint(
      rpc(
        toolCall("get_problem", { problemId: PROBLEM_ID }),
        withKey(generateMcpKeySecret().secret),
      ),
    );

    expect(await toolText(response)).toMatchObject({ isError: true });
  });

  it("answers a plain message when a tool's reading fails", async () => {
    const failingSources = sources();
    failingSources.revenue.mockRejectedValueOnce(
      new Error("Failed query: select * from payments params: secret"),
    );
    const endpoint = createMcpEndpoint(dependencies({ sources: failingSources }));

    const response = await endpoint(
      rpc(toolCall("get_revenue", {}), withKey(generateMcpKeySecret().secret)),
    );

    const answer = await toolText(response);
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("Não deu para ler agora");
    expect(answer.text).not.toContain("Failed query");
  });

  it("passes the log filters with the 24-hour default", async () => {
    const deps = dependencies();
    const endpoint = createMcpEndpoint(deps);

    const response = await endpoint(
      rpc(
        toolCall("list_logs", { level: "error", event: "order." }),
        withKey(generateMcpKeySecret().secret),
      ),
    );

    expect(response.status).toBe(200);
    expect(deps.sources.logs).toHaveBeenCalledWith({
      period: "24h",
      level: "error",
      event: "order.",
      limit: 25,
    });
  });

  it("reads the revenue of the month asked", async () => {
    const deps = dependencies();
    const endpoint = createMcpEndpoint(deps);

    const response = await endpoint(
      rpc(toolCall("get_revenue", { month: "2026-11" }), withKey(generateMcpKeySecret().secret)),
    );

    expect((await toolText(response)).isError).toBe(false);
    expect(deps.sources.revenue).toHaveBeenCalledWith({ month: "2026-11" });
  });

  it("refuses a month that does not exist", async () => {
    const deps = dependencies();
    const endpoint = createMcpEndpoint(deps);

    const response = await endpoint(
      rpc(toolCall("get_revenue", { month: "2026-13" }), withKey(generateMcpKeySecret().secret)),
    );

    expect((await toolText(response)).isError).toBe(true);
    expect(deps.sources.revenue).not.toHaveBeenCalled();
  });
});
