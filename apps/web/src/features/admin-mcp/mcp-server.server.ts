import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { logger } from "@sellbridge/shared/logger";
import { hasStaffPermission, type StaffPermission } from "@sellbridge/shared/staff-access";
import { z } from "zod";
import { type ListLogsInput, listLogsInputSchema } from "./mcp-logs";
import { type NumbersPeriodInput, numbersPeriodInputSchema } from "./mcp-numbers";
import {
  getProblemInputSchema,
  type ListProblemsInput,
  listProblemsInputSchema,
} from "./mcp-problem-presenter";

/** Where the tools read from; the endpoint passes the database, tests pass fixed rows. */
export interface McpProblemSource {
  list: (input: ListProblemsInput) => Promise<unknown>;
  get: (problemId: string) => Promise<unknown>;
}

export interface McpSources {
  problems: McpProblemSource;
  logs: (input: ListLogsInput) => Promise<unknown>;
  revenue: (input: NumbersPeriodInput) => Promise<unknown>;
  supportReport: (input: NumbersPeriodInput) => Promise<unknown>;
  shipments: () => Promise<unknown>;
  marketplaces: () => Promise<unknown>;
  reviews: (input: NumbersPeriodInput) => Promise<unknown>;
}

/** Who is asking: the key's visible prefix for the logs, and its creator's role for the tools. */
interface McpCaller {
  keyPrefix: string;
  creatorRole: string | null;
}

const SERVER_INFO = { name: "sellbridge-admin", version: "1.1.0" };
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
/** The tools take a few small fields; anything bigger is not a real request. */
export const MCP_MAXIMUM_REQUEST_BYTES = 64 * 1024;
const NO_INPUT = z.object({});
const PERIOD_NOTE =
  "Period: a month (YYYY-MM) or a from/to range of days; omit both for the current month. The answer compares with the period before.";

function jsonContent(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

/** What a tool answers when the thing asked for is not there: Claude reads it as an error. */
class ToolRefusal {
  readonly message: string;

  constructor(message: string) {
    this.message = message;
  }
}

interface ReadTool {
  name: string;
  title: string;
  description: string;
  /** The same permission the matching admin page asks of its reader. */
  permission: StaffPermission;
  inputSchema: z.ZodObject;
  /** Gets the input the SDK already checked against `inputSchema`; it parses again for its type. */
  read: (input: unknown) => Promise<unknown>;
}

/** A tool shows up only when the key's creator may open the same page in the admin panel. */
function registerReadTool(server: McpServer, caller: McpCaller, tool: ReadTool): void {
  if (!hasStaffPermission(caller.creatorRole, tool.permission)) {
    return;
  }
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: READ_ONLY,
    },
    async (input) => {
      logger.info("admin_mcp.tool_called", { tool: tool.name, keyPrefix: caller.keyPrefix });
      const result = await readOrFailPlainly(tool, caller, input);
      if (result instanceof ToolRefusal) {
        return { ...jsonContent({ error: result.message }), isError: true };
      }
      return jsonContent(result);
    },
  );
}

/** A failed read is logged here; the assistant only gets a plain message, never the raw error. */
async function readOrFailPlainly(
  tool: ReadTool,
  caller: McpCaller,
  input: unknown,
): Promise<unknown> {
  try {
    return await tool.read(input);
  } catch (error) {
    logger.error("admin_mcp.tool_failed", {
      tool: tool.name,
      keyPrefix: caller.keyPrefix,
      errorName: error instanceof Error ? error.name : "unknown",
    });
    return new ToolRefusal("Não deu para ler agora. Tente de novo em instantes.");
  }
}

function registerProblemTools(server: McpServer, caller: McpCaller, sources: McpSources): void {
  registerReadTool(server, caller, {
    name: "list_problems",
    title: "Listar problemas",
    description:
      "Lists the SellBridge admin Problems (errors the site recorded, with how often and when), newest first. Read-only.",
    permission: "audit.view",
    inputSchema: listProblemsInputSchema,
    read: (input) => sources.problems.list(listProblemsInputSchema.parse(input)),
  });
  registerReadTool(server, caller, {
    name: "get_problem",
    title: "Abrir um problema",
    description:
      "Opens one admin Problem with its context (the recorded log fields). E-mails, documents, phones, tokens and address fields are masked; the account and store names stay, so the team knows whose case it is. Read-only.",
    permission: "audit.view",
    inputSchema: getProblemInputSchema,
    read: async (input) => {
      const problem = await sources.problems.get(getProblemInputSchema.parse(input).problemId);
      if (problem === null) {
        return new ToolRefusal(
          "Este problema não existe mais: some depois de 30 dias sem acontecer.",
        );
      }
      return problem;
    },
  });
  registerReadTool(server, caller, {
    name: "list_logs",
    title: "Ler os registros",
    description:
      "Reads the server's log lines (the admin \"Registros\" tab), newest first, with personal data masked. Use from/until around a problem's lastSeenAt, or a trace id, to see what happened before it. Read-only.",
    permission: "audit.view",
    inputSchema: listLogsInputSchema,
    read: (input) => sources.logs(listLogsInputSchema.parse(input)),
  });
}

function registerNumberTools(server: McpServer, caller: McpCaller, sources: McpSources): void {
  registerReadTool(server, caller, {
    name: "get_revenue",
    title: "Receita do SellBridge",
    description: `SellBridge's own money in a period: plan charges received, new and current subscribers, and the 4% fee on supplier payments (sold, expected, received, on its way, missing). Totals only, in BRL cents. ${PERIOD_NOTE}`,
    permission: "settings.manage",
    inputSchema: numbersPeriodInputSchema,
    read: (input) => sources.revenue(numbersPeriodInputSchema.parse(input)),
  });
  registerReadTool(server, caller, {
    name: "get_support_report",
    title: "Relatório do suporte",
    description: `The support report's figures in a period (tickets opened and closed, on-time rate, response times, rating, new resellers and suppliers), each with the previous period. No names. ${PERIOD_NOTE}`,
    permission: "support.metrics",
    inputSchema: numbersPeriodInputSchema,
    read: (input) => sources.supportReport(numbersPeriodInputSchema.parse(input)),
  });
  registerReadTool(server, caller, {
    name: "get_shipment_counts",
    title: "Envios agora",
    description:
      "How many parcels are in each shipping group right now (all, late, with a problem, in transit, delivered).",
    permission: "shipments.view",
    inputSchema: NO_INPUT,
    read: () => sources.shipments(),
  });
  registerReadTool(server, caller, {
    name: "get_marketplace_health",
    title: "Conexões com os marketplaces",
    description:
      "Shopee and Mercado Livre right now: health, last successful sync and notice, connected stores, stores needing reconnection, recent orders and the most frequent failures.",
    permission: "audit.view",
    inputSchema: NO_INPUT,
    read: () => sources.marketplaces(),
  });
  registerReadTool(server, caller, {
    name: "get_review_summary",
    title: "Avaliações dos fornecedores",
    description: `Supplier reviews in a period: average stars, how many, how many with 3 stars or fewer, and the most marked complaint. ${PERIOD_NOTE}`,
    permission: "reviews.moderate",
    inputSchema: numbersPeriodInputSchema,
    read: (input) => sources.reviews(numbersPeriodInputSchema.parse(input)),
  });
}

function buildServer(sources: McpSources, caller: McpCaller): McpServer {
  const server = new McpServer(SERVER_INFO);
  registerProblemTools(server, caller, sources);
  registerNumberTools(server, caller, sources);
  return server;
}

function callerOf(authInfo: { clientId: string; extra?: Record<string, unknown> } | undefined) {
  const role = authInfo?.extra?.["creatorRole"];
  return {
    keyPrefix: authInfo?.clientId ?? "unknown",
    creatorRole: typeof role === "string" ? role : null,
  };
}

/**
 * Stateless: a fresh server per request. The endpoint passes the key's visible prefix as
 * `clientId` and its creator's role in `extra`, so each call is logged by key and each tool
 * follows the creator's permissions.
 */
export function createAdminMcpHandler(sources: McpSources) {
  return createMcpHandler((context) => buildServer(sources, callerOf(context.authInfo)), {
    maxRequestBodySize: MCP_MAXIMUM_REQUEST_BYTES,
    onerror: (error) =>
      logger.warn("admin_mcp.protocol_error", {
        errorName: error instanceof Error ? error.name : "unknown",
      }),
  });
}
