import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAdminMcpHandler, type McpSources } from "./mcp-server.server";

const EMPTY_SOURCES: McpSources = {
  problems: { list: async () => ({}), get: async () => null },
  logs: async () => ({}),
  revenue: async () => ({}),
  supportReport: async () => ({}),
  shipments: async () => ({}),
  marketplaces: async () => ({}),
  reviews: async () => ({}),
};

/** No tool at all answers the list with an error instead of an empty list. */
const toolListSchema = z.object({
  result: z.object({ tools: z.array(z.object({ name: z.string() })) }).optional(),
});

async function toolNamesFor(creatorRole: string | null): Promise<string[]> {
  const handler = createAdminMcpHandler(EMPTY_SOURCES);
  const response = await handler.fetch(
    new Request("https://app.sellbridge.test/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
    {
      authInfo: {
        token: "sb_mcp_test",
        clientId: "sb_mcp_test",
        scopes: [],
        extra: { creatorRole },
      },
    },
  );
  const raw = await response.text();
  const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
  const body = JSON.parse(dataLine === undefined ? raw : dataLine.slice("data: ".length));
  const tools = toolListSchema.parse(body).result?.tools ?? [];
  return tools.map((tool) => tool.name).toSorted();
}

describe("admin MCP tools by the creator's role", () => {
  it("shows a supervisor only the support, shipping and review numbers", async () => {
    expect(await toolNamesFor("supervisor")).toEqual([
      "get_review_summary",
      "get_shipment_counts",
      "get_support_report",
    ]);
  });

  it("shows no tool when the creator has no team role", async () => {
    expect(await toolNamesFor(null)).toEqual([]);
  });
});
