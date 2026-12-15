import { originValidationResponse } from "@modelcontextprotocol/server";
import type { ActiveAdminMcpKey } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import {
  isMcpKeyHolderAllowed,
  mcpRateWindowStart,
  mcpRetryAfterSeconds,
  MCP_REQUESTS_PER_MINUTE,
} from "./mcp-access";
import { hashMcpKeySecret, readMcpBearerSecret } from "./mcp-key-secret.server";
import { createAdminMcpHandler, type McpSources } from "./mcp-server.server";

/** What the endpoint needs from outside; the route passes the database, tests pass fakes. */
export interface McpEndpointDependencies {
  findKey: (secretHash: string, now: Date) => Promise<ActiveAdminMcpKey | null>;
  countRequest: (keyId: string, windowStart: Date) => Promise<number>;
  touchKey: (keyId: string, now: Date) => Promise<void>;
  sources: McpSources;
  /** Hostnames a browser page may call from (the app's own); non-browser clients send no Origin. */
  allowedOriginHostnames: string[];
  now?: () => Date;
}

const REALM = 'Bearer realm="sellbridge-mcp"';

function refusal(status: number, message: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

function missingKey(): Response {
  return refusal(401, "Envie a chave do Claude no cabeçalho Authorization: Bearer sb_mcp_...", {
    "www-authenticate": REALM,
  });
}

/** One answer for unknown, revoked, expired and no-longer-admin keys: it never says which. */
function invalidKey(): Response {
  return refusal(
    401,
    "Chave do Claude inválida, revogada ou vencida. Crie outra em Admin › Claude.",
    { "www-authenticate": `${REALM}, error="invalid_token"` },
  );
}

function rateLimited(retryAfterSeconds: number): Response {
  return refusal(
    429,
    `Até ${MCP_REQUESTS_PER_MINUTE} consultas por minuto por chave. Tente de novo em ${retryAfterSeconds} s.`,
    { "retry-after": String(retryAfterSeconds) },
  );
}

async function authorize(
  request: Request,
  dependencies: McpEndpointDependencies,
  now: Date,
): Promise<ActiveAdminMcpKey | Response> {
  const secret = readMcpBearerSecret(request.headers);
  if (secret === null) {
    return missingKey();
  }
  const key = await dependencies.findKey(hashMcpKeySecret(secret), now);
  if (key === null || !isMcpKeyHolderAllowed(key)) {
    return invalidKey();
  }
  const requests = await dependencies.countRequest(key.id, mcpRateWindowStart(now));
  const retryAfter = mcpRetryAfterSeconds(requests, now);
  if (retryAfter !== null) {
    return rateLimited(retryAfter);
  }
  await dependencies.touchKey(key.id, now);
  return key;
}

/** `/api/mcp`: the team's Claude reads the admin pages with a key; nothing here writes. */
export function createMcpEndpoint(dependencies: McpEndpointDependencies) {
  const handler = createAdminMcpHandler(dependencies.sources);
  const clock = dependencies.now ?? (() => new Date());
  return async function handleMcpRequest(request: Request): Promise<Response> {
    const startedAt = Date.now();
    const rejectedOrigin = originValidationResponse(request, dependencies.allowedOriginHostnames);
    if (rejectedOrigin !== undefined) {
      return rejectedOrigin;
    }
    const authorized = await authorize(request, dependencies, clock());
    if (authorized instanceof Response) {
      logger.warn("admin_mcp.request_refused", { status: authorized.status });
      return authorized;
    }
    const response = await handler.fetch(request, {
      authInfo: {
        token: authorized.prefix,
        clientId: authorized.prefix,
        scopes: [],
        extra: { creatorRole: authorized.creatorRole },
      },
    });
    logger.info("admin_mcp.request", {
      adminMcpKeyId: authorized.id,
      keyPrefix: authorized.prefix,
      method: request.method,
      status: response.status,
      durationMilliseconds: Date.now() - startedAt,
    });
    return response;
  };
}
