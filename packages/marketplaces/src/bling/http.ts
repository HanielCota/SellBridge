import { logger } from "@sellbridge/shared/logger";
import type { z } from "zod";
import { isMarketplaceError, marketplaceAuthError, marketplaceError } from "../errors.ts";
import { fetchWithRetry, type FetchLike, type RetryOptions } from "../http.ts";
import { blingErrorResponseSchema } from "./schemas.ts";

export const BLING_API_BASE_URL = "https://api.bling.com.br/Api/v3";

/**
 * Bling returns JWTs only to clients that ask with this header, on the token calls and on every
 * API call; opaque tokens are deprecated (developer.bling.com.br/migracao-jwt).
 */
export const BLING_JWT_HEADERS = { "enable-jwt": "1" } as const;

export interface BlingHttpOptions {
  readonly fetchImplementation: FetchLike;
  readonly retry?: Partial<RetryOptions>;
}

const RECONNECT_MESSAGE = "A conta do Bling precisa ser conectada de novo";
const BLING_REFUSED_MESSAGE = "O Bling não aceitou agora. Tente de novo daqui a pouco.";

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.trim() === "") {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    logger.warn("bling.unreadable_response", { status: response.status });
    throw marketplaceError("O Bling respondeu num formato inesperado", {
      retryable: false,
      status: response.status,
      cause: error,
    });
  }
}

/** Bling's words for what is wrong: each field's message, else the error's description. */
function blingIssues(error: z.infer<typeof blingErrorResponseSchema>["error"]): string[] {
  const fieldMessages = (error.fields ?? []).flatMap((field) => [
    field.msg,
    ...(field.collection ?? []).map((line) => line.msg),
  ]);
  const messages = fieldMessages
    .map((message) => message.trim())
    .filter((message) => message !== "");
  if (messages.length > 0) {
    return messages;
  }
  const description = error.description?.trim() ?? "";
  return description === "" ? [] : [description];
}

const PERMISSION_MISSING_STATUS = 403;

/**
 * Bling refused the call because the account's authorization lacks the scope it needs: a grant
 * made before the app gained that scope. Only a new authorization (reconnecting) fixes it.
 */
export function isBlingPermissionError(error: unknown): boolean {
  return isMarketplaceError(error) && error.details.status === PERMISSION_MISSING_STATUS;
}

function blingFailure(response: Response, body: unknown, path: string): Error {
  const parsed = blingErrorResponseSchema.safeParse(body);
  const type = parsed.success ? parsed.data.error.type : null;
  const issues = parsed.success ? blingIssues(parsed.data.error) : [];
  // Field messages may quote what was sent (a document, an address): only their count is logged.
  logger.warn("bling.refused", { status: response.status, path, type, issues: issues.length });
  if (response.status === 401) {
    return marketplaceAuthError(RECONNECT_MESSAGE);
  }
  if (response.status === PERMISSION_MISSING_STATUS) {
    return marketplaceError("O aplicativo do Bling não tem permissão para esta ação", {
      retryable: false,
      status: PERMISSION_MISSING_STATUS,
      causes: type === null ? [] : [type],
    });
  }
  const retryable = response.status === 429 || response.status >= 500;
  return marketplaceError(BLING_REFUSED_MESSAGE, {
    retryable,
    status: response.status,
    causes: type === null ? [] : [type],
    issues,
  });
}

/**
 * One Bling call: retries timeouts and 429/5xx (GET) or only 429 (POST), turns failures into
 * marketplace errors (401 → reconnect) and validates the answer with `schema`.
 */
export async function blingRequest<Result>(
  options: BlingHttpOptions,
  request: { url: string; init: RequestInit; schema: z.ZodType<Result> },
): Promise<Result> {
  const response = await fetchWithRetry(
    options.fetchImplementation,
    request.url,
    request.init,
    options.retry,
  );
  const body = await readJson(response);
  if (!response.ok) {
    throw blingFailure(response, body, new URL(request.url).pathname);
  }
  const parsed = request.schema.safeParse(body);
  if (!parsed.success) {
    logger.warn("bling.unexpected_response", {
      path: new URL(request.url).pathname,
      issues: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join(".")),
    });
    throw marketplaceError("O Bling respondeu num formato inesperado", {
      retryable: false,
      status: response.status,
    });
  }
  return parsed.data;
}
