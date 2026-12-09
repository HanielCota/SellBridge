import type { AppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { z } from "zod";
import {
  APP_PERMISSION_MISSING_CAUSE,
  marketplaceAuthError,
  marketplaceError,
  SHIPMENT_NOT_AVAILABLE_CAUSE,
} from "../errors.ts";
import { fetchWithRetry, isIdempotentMethod, type FetchLike, type RetryOptions } from "../http.ts";
import {
  blockingCauses,
  explainMercadoLivreError,
  isMercadoLivrePolicyRefusal,
  mercadoLivreFixedBy,
} from "./error-messages.ts";
import { readMercadoLivreJson } from "./json.ts";
import { errorBodySchema } from "./schemas.ts";

export interface MercadoLivreConfig {
  clientId: string | undefined;
  clientSecret: string | undefined;
  fetchImplementation?: FetchLike;
  retry?: Partial<RetryOptions>;
  now?: () => Date;
}

const API_URL = "https://api.mercadolibre.com";

/** Dependencies shared by the module-level request helpers. */
export interface MercadoLivreContext {
  readonly config: MercadoLivreConfig;
  readonly fetchImplementation: FetchLike;
  readonly now: () => Date;
}

interface JsonRequest<TResponse> {
  readonly schema: z.ZodType<TResponse>;
  readonly path: string;
  readonly init?: RequestInit & { accessToken?: string };
}

export function credentials(config: MercadoLivreConfig): {
  clientId: string;
  clientSecret: string;
} {
  if (!config.clientId || !config.clientSecret) {
    throw marketplaceError("Integração com o Mercado Livre não configurada", {
      retryable: false,
    });
  }
  return { clientId: config.clientId, clientSecret: config.clientSecret };
}

/** Longest marketplace text kept in one log entry. */
const LOGGED_TEXT_LENGTH = 500;

function forLog(text: string | undefined): string | undefined {
  return text?.replace(/\s+/g, " ").slice(0, LOGGED_TEXT_LENGTH);
}

/** The screen only names the code; the marketplace's own words stay here for support. */
export function logRefusal(raw: unknown, status: number, path: string): void {
  const body = errorBodySchema.safeParse(raw);
  logger.warn("mercado_livre.refused", {
    status,
    path,
    error: forLog(body.success ? (body.data.error ?? body.data.code) : undefined),
    message: forLog(body.success ? body.data.message : undefined),
    causes: blockingCauses(raw).map((cause) => ({
      code: forLog(cause.code),
      message: forLog(cause.message),
    })),
  });
}

function refusalCauses(raw: unknown): string[] {
  const codes = blockingCauses(raw).flatMap((cause) =>
    cause.code === undefined ? [] : [cause.code],
  );
  return isMercadoLivrePolicyRefusal(raw) ? [...codes, APP_PERMISSION_MISSING_CAUSE] : codes;
}

export function mercadoLivreShipmentUnavailable(status: 204 | 404): AppError {
  return marketplaceError(
    "O Mercado Livre ainda não informou um envio para este pedido. Confira o envio no Mercado Livre ou tente de novo mais tarde.",
    { status, retryable: false, causes: [SHIPMENT_NOT_AVAILABLE_CAUSE] },
  );
}

/**
 * A 5xx on a POST/PATCH (creating an item, rotating a single-use refresh token) does not say
 * whether it took effect, so it is reported as permanent instead of letting a job repeat it.
 */
async function readError(
  response: Response,
  request: { readonly isIdempotent: boolean; readonly path: string },
): Promise<AppError> {
  const raw = await readMercadoLivreJson(response);
  const body = errorBodySchema.safeParse(raw);
  logRefusal(raw, response.status, request.path);
  if (response.status === 401 || (body.success && body.data.error === "invalid_grant")) {
    return marketplaceAuthError();
  }
  if (
    response.status === 404 &&
    body.success &&
    body.data.error === "not_found_shipping_for_order_id" &&
    /^\/orders\/\d+\/shipments$/.test(request.path)
  ) {
    return mercadoLivreShipmentUnavailable(404);
  }
  const retryable = response.status === 429 || (request.isIdempotent && response.status >= 500);
  return marketplaceError(explainMercadoLivreError(raw, response.status), {
    retryable,
    status: response.status,
    // The validation codes, for the logs: the message already says them in Portuguese.
    causes: refusalCauses(raw),
    fixedBy: mercadoLivreFixedBy(raw),
  });
}

export async function requestJson<TResponse>(
  context: MercadoLivreContext,
  request: JsonRequest<TResponse>,
): Promise<TResponse> {
  const { accessToken, ...requestInit } = request.init ?? {};
  const headers = new Headers(requestInit.headers);
  headers.set("accept", "application/json");
  if (accessToken) {
    headers.set("authorization", `Bearer ${accessToken}`);
  }
  const url = request.path.startsWith("http") ? request.path : `${API_URL}${request.path}`;
  const response = await fetchWithRetry(
    context.fetchImplementation,
    url,
    { ...requestInit, headers },
    context.config.retry,
  );
  if (!response.ok) {
    throw await readError(response, {
      isIdempotent: isIdempotentMethod(requestInit.method),
      path: new URL(url).pathname,
    });
  }
  const parsed = request.schema.safeParse(await readMercadoLivreJson(response));
  if (!parsed.success) {
    // Field names only, never values: support needs to see which field Mercado Livre changed.
    const path = new URL(url).pathname;
    const fieldPath = parsed.error.issues[0]?.path.map(String).join(".") ?? "(desconhecido)";
    logger.warn("mercado_livre.unexpected_response", {
      path,
      fieldPath,
      reason: `Campo "${fieldPath}" fora do formato esperado em ${path}`,
    });
    throw marketplaceError("Resposta inesperada do Mercado Livre", { retryable: false });
  }
  return parsed.data;
}
