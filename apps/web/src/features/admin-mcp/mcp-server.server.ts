import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { logger } from "@sellbridge/shared/logger";
import {
  getProblemInputSchema,
  type ListProblemsInput,
  listProblemsInputSchema,
} from "./mcp-problem-presenter";

/** Where the two tools read from; the endpoint passes the database, tests pass fixed rows. */
export interface McpProblemSource {
  list: (input: ListProblemsInput) => Promise<unknown>;
  get: (problemId: string) => Promise<unknown>;
}

const SERVER_INFO = { name: "sellbridge-problems", version: "1.0.0" };
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
/** The tools take a few small fields; anything bigger is not a real request. */
const MAXIMUM_REQUEST_BYTES = 64 * 1024;

function jsonContent(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function buildServer(source: McpProblemSource, keyPrefix: string): McpServer {
  const server = new McpServer(SERVER_INFO);
  server.registerTool(
    "list_problems",
    {
      title: "Listar problemas",
      description:
        "Lists the SellBridge admin Problems (errors the site recorded, with how often and when), newest first. Read-only.",
      inputSchema: listProblemsInputSchema,
      annotations: READ_ONLY,
    },
    async (input) => {
      logger.info("admin_mcp.tool_called", { tool: "list_problems", keyPrefix });
      return jsonContent(await source.list(input));
    },
  );
  server.registerTool(
    "get_problem",
    {
      title: "Abrir um problema",
      description:
        "Opens one admin Problem with its context (the recorded log fields, already without personal data). Read-only.",
      inputSchema: getProblemInputSchema,
      annotations: READ_ONLY,
    },
    async ({ problemId }) => {
      logger.info("admin_mcp.tool_called", { tool: "get_problem", keyPrefix, problemId });
      const problem = await source.get(problemId);
      if (problem === null) {
        return {
          ...jsonContent({
            error: "Este problema não existe mais: some depois de 30 dias sem acontecer.",
          }),
          isError: true,
        };
      }
      return jsonContent(problem);
    },
  );
  return server;
}

/**
 * Stateless: a fresh server per request. The endpoint passes the key's visible prefix as
 * `clientId`, so each tool call is logged by key.
 */
export function createProblemsMcpHandler(source: McpProblemSource) {
  return createMcpHandler(
    (context) => buildServer(source, context.authInfo?.clientId ?? "unknown"),
    {
      maxRequestBodySize: MAXIMUM_REQUEST_BYTES,
      onerror: (error) => logger.warn("admin_mcp.protocol_error", { error }),
    },
  );
}
