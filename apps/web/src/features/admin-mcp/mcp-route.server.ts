import {
  countAdminMcpRequest,
  findActiveAdminMcpKey,
  touchAdminMcpKey,
} from "@sellbridge/database/repositories";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { handleApi } from "@/lib/server/http";
import { createMcpEndpoint } from "./mcp-endpoint.server";
import { listLogsForClaude } from "./mcp-logs.server";
import {
  loadMarketplacesForClaude,
  loadRevenueForClaude,
  loadReviewSummaryForClaude,
  loadShipmentCountsForClaude,
  loadSupportReportForClaude,
} from "./mcp-numbers.server";
import { getProblemForClaude, listProblemsForClaude } from "./mcp-problems.server";

function appHostnames(): string[] {
  const origins = [environment.APP_URL, ...environment.BETTER_AUTH_TRUSTED_ORIGINS];
  return origins.map((origin) => new URL(origin).hostname);
}

let endpoint: ((request: Request) => Promise<Response>) | null = null;

/** Built on first use, so importing the route does no work at startup. */
function mcpEndpoint(): (request: Request) => Promise<Response> {
  if (endpoint !== null) {
    return endpoint;
  }
  endpoint = createMcpEndpoint({
    findKey: (secretHash, now) => findActiveAdminMcpKey(database, secretHash, now),
    countRequest: (keyId, windowStart) => countAdminMcpRequest(database, keyId, windowStart),
    touchKey: (keyId, now) => touchAdminMcpKey(database, keyId, now),
    sources: {
      problems: {
        list: (input) => listProblemsForClaude(input, new Date()),
        get: (problemId) => getProblemForClaude(problemId),
      },
      logs: (input) => listLogsForClaude(input, new Date()),
      revenue: (input) => loadRevenueForClaude(input, new Date()),
      supportReport: (input) => loadSupportReportForClaude(input, new Date()),
      shipments: () => loadShipmentCountsForClaude(),
      marketplaces: () => loadMarketplacesForClaude(new Date()),
      reviews: (input) => loadReviewSummaryForClaude(input, new Date()),
    },
    allowedOriginHostnames: appHostnames(),
  });
  return endpoint;
}

export async function mcpRouteHandler({ request }: { request: Request }): Promise<Response> {
  return handleApi("admin_mcp.request", () => mcpEndpoint()(request));
}
