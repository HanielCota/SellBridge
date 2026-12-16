import { originValidationResponse, readRequestBody } from "@modelcontextprotocol/server";
import type { ActiveAdminMcpKey } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import {
  isMcpKeyHolderAllowed,
  mcpRateWindowStart,
  mcpRetryAfterSeconds,
  MCP_REQUESTS_PER_MINUTE,
} from "./mcp-access";
import { hashMcpKeySecret, readMcpBearerSecret } from "./mcp-key-secret.server";
import {
  createAdminMcpHandler,
  MCP_MAXIMUM_REQUEST_BYTES,
  type McpSources,
} from "./mcp-server.server";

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
  return refusal(
    401,
    "Envie a chave do assistente de IA no cabeçalho Authorization: Bearer sb_mcp_...",
    {
      "www-authenticate": REALM,
    },
  );
}

/** One answer for unknown, revoked, expired and no-longer-admin keys: it never says which. */
function invalidKey(): Response {
  return refusal(
    401,
    "Chave do assistente de IA inválida, revogada ou vencida. Crie outra em Admin › Assistentes de IA.",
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

/**
 * Reads a POST body once, so the per-key limit counts every tool call: a JSON-RPC batch
 * would run many calls inside one counted request.
 */
async function readSingleMessage(request: Request): Promise<{ parsedBody: unknown } | Response> {
  if (request.method.toUpperCase() !== "POST") {
    return { parsedBody: undefined };
  }
  const body = await readRequestBody(request, MCP_MAXIMUM_REQUEST_BYTES);
  if (body.tooLarge) {
    return refusal(413, "Consulta grande demais: mande até 64 KB por vez.");
  }
  const parsedBody = parseJson(body.text);
  if (parsedBody === undefined) {
    return refusal(400, "A consulta não é um JSON válido.");
  }
  if (Array.isArray(parsedBody)) {
    return refusal(400, "Mande uma consulta por vez: lotes não são aceitos.");
  }
  return { parsedBody };
}

function parseJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch (error) {
    // The parser's message quotes part of the body, so only its kind and the size are logged.
    logger.warn("admin_mcp.body_not_json", {
      errorName: error instanceof Error ? error.name : "unknown",
      bodyLength: text.length,
    });
    return undefined;
  }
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

/** `/api/mcp`: the team's AI assistant reads the admin pages with a key; nothing here writes. */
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
    const message = await readSingleMessage(request);
    if (message instanceof Response) {
      logger.warn("admin_mcp.request_refused", { status: message.status });
      return message;
    }
    const response = await handler.fetch(request, {
      parsedBody: message.parsedBody,
      authInfo: {
        token: authorized.prefix,
        clientId: authorized.prefix,
        scopes: [],
        extra: { creatorRole: authorized.creatorRole },
      },
    });
    response.headers.set("cache-control", "no-store, no-transform");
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
