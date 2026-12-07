import { logger } from "@sellbridge/shared/logger";
import { parseJsonText, readBodyWithin } from "@sellbridge/shared/http-body";
import type { z } from "zod";
import { asaasErrorResponseSchema, asaasSingleErrorResponseSchema } from "./schemas.ts";

/**
 * Asaas's API, from its official docs (docs.asaas.com, read 15/11/2026):
 * keys and base URLs https://docs.asaas.com/docs/chaves-de-api
 * subaccounts https://docs.asaas.com/reference/criar-subconta
 * escrow https://docs.asaas.com/docs/introducao-conta-escrow
 * split https://docs.asaas.com/docs/split-de-pagamentos
 * charges https://docs.asaas.com/reference/criar-nova-cobranca
 * refunds https://docs.asaas.com/reference/estornar-cobranca
 * webhooks https://docs.asaas.com/docs/receba-eventos-do-asaas-no-seu-endpoint-de-webhook
 */
export const ASAAS_SANDBOX_API_URL = "https://api-sandbox.asaas.com/v3";
export const ASAAS_PRODUCTION_API_URL = "https://api.asaas.com/v3";

const REQUEST_TIMEOUT_IN_MS = 15_000;
const TOO_MANY_REQUESTS = 429;
/** Asaas's own words when an account went over its request limits, sent as a 400 (07/12/2026). */
const RATE_LIMIT_WORDS = "excesso de consultas";
/** A wait Asaas announces up to this long is waited for once; a longer one goes back to the caller. */
const MAX_RATE_LIMIT_WAIT_IN_MS = 5_000;
const MS_PER_SECOND = 1000;
/** Asaas answers in a few kilobytes; a larger body is refused before it fills memory. */
const MAX_BODY_BYTES = 1024 * 1024;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AsaasHttpOptions {
  readonly fetchImplementation: FetchLike;
  /** `ASAAS_SANDBOX_API_URL`, `ASAAS_PRODUCTION_API_URL` or a local stand-in in tests. */
  readonly baseUrl: string;
  /** How a short wait asked by Asaas is waited for; a stand-in in tests. */
  readonly wait?: (durationInMs: number) => Promise<void>;
}

export class AsaasError extends Error {
  /** The HTTP status, or null when Asaas could not be reached or answered something unreadable. */
  readonly status: number | null;
  /** Asaas's own codes for the refusal (`errors[].code`). */
  readonly codes: readonly string[];
  /** Asaas's own words for the refusal (`errors[].description`), safe to show to the team. */
  readonly issues: readonly string[];
  /** The Asaas path that answered, without its query (which carries parcel ids). */
  readonly path: string | null;

  constructor(
    message: string,
    details: {
      status: number | null;
      codes?: readonly string[];
      issues?: readonly string[];
      path?: string;
    },
  ) {
    super(message);
    this.name = "AsaasError";
    this.status = details.status;
    this.codes = details.codes ?? [];
    this.issues = details.issues ?? [];
    this.path = details.path ?? null;
  }

  /** Asaas refused the key itself: the account's access must be set up again. */
  get refusedCredentials(): boolean {
    return this.status === 401;
  }

  /**
   * Asaas asked to wait (too many requests on the account): nothing was done, and the same call
   * works again later. Asaas documents a 429, but has also answered a 400 with its own words.
   */
  get rateLimited(): boolean {
    if (this.status === TOO_MANY_REQUESTS) {
      return true;
    }
    return this.issues.some((issue) => issue.toLowerCase().includes(RATE_LIMIT_WORDS));
  }

  /**
   * A write that timed out or got a server error may still have gone through: the caller must
   * read the state back before trying again, never repeat it blindly.
   */
  get outcomeUnknown(): boolean {
    return this.status === null || this.status >= 500;
  }
}

export function isAsaasError(error: unknown): error is AsaasError {
  return error instanceof AsaasError;
}

export interface AsaasRequest<Result> {
  readonly path: string;
  readonly method?: "GET" | "POST" | "PUT" | "DELETE";
  readonly body?: unknown;
  readonly schema: z.ZodType<Result>;
}

function refusalEntries(
  body: unknown,
): { code?: string | undefined; description?: string | undefined }[] {
  const listed = asaasErrorResponseSchema.safeParse(body);
  if (listed.success) {
    return listed.data.errors;
  }
  const single = asaasSingleErrorResponseSchema.safeParse(body);
  if (single.success) {
    return [{ code: single.data.code, description: single.data.message }];
  }
  return [];
}

function refusal(path: string, status: number, body: unknown): AsaasError {
  const errors = refusalEntries(body);
  return new AsaasError(`Asaas answered ${status} on ${path}`, {
    status,
    path,
    codes: errors.flatMap((entry) => (entry.code === undefined ? [] : [entry.code])),
    issues: errors.flatMap((entry) =>
      entry.description === undefined || entry.description.trim() === "" ? [] : [entry.description],
    ),
  });
}

async function send(
  options: AsaasHttpOptions,
  request: AsaasRequest<unknown> & { readonly apiKey: string },
  path: string,
): Promise<Response> {
  try {
    return await options.fetchImplementation(`${options.baseUrl}${request.path}`, {
      method: request.method ?? "GET",
      headers: {
        access_token: request.apiKey,
        accept: "application/json",
        "user-agent": "SellBridge",
        ...(request.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_IN_MS),
    });
  } catch (error) {
    throw new AsaasError(`Asaas unreachable on ${path}: ${String(error)}`, {
      status: null,
    });
  }
}

/** A refusal asking to wait, with the wait Asaas announced (null when it did not say). */
class AsaasRateLimitedError extends AsaasError {
  readonly waitInMs: number | null;

  constructor(refused: AsaasError, waitInMs: number | null) {
    super(refused.message, {
      status: refused.status,
      codes: refused.codes,
      issues: refused.issues,
      ...(refused.path === null ? {} : { path: refused.path }),
    });
    this.waitInMs = waitInMs;
  }
}

/**
 * How long Asaas asked to wait, from `RateLimit-Reset` or `Retry-After` (seconds, per
 * docs.asaas.com/docs/requisições-bloqueadas-por-ausência-de-controle-de-limites); null when it
 * did not say.
 */
function announcedWaitInMs(headers: Headers): number | null {
  const announced = headers.get("ratelimit-reset") ?? headers.get("retry-after");
  if (announced === null || announced.trim() === "") {
    return null;
  }
  const seconds = Number(announced);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  return Math.ceil(seconds * MS_PER_SECOND);
}

async function waitFor(durationInMs: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, durationInMs);
  });
}

/**
 * One Asaas call with the given key, with the answer checked against `schema`. A timed-out write
 * may have gone through, so it is never repeated here. Only an answer asking to wait (nothing was
 * done) is sent once more, and only when Asaas announced a short wait.
 */
export async function asaasRequest<Result>(
  options: AsaasHttpOptions,
  request: AsaasRequest<Result> & { readonly apiKey: string },
): Promise<Result> {
  try {
    return await asaasRequestOnce(options, request);
  } catch (error) {
    if (!(error instanceof AsaasRateLimitedError)) {
      throw error;
    }
    const waitInMs = error.waitInMs;
    if (waitInMs === null || waitInMs > MAX_RATE_LIMIT_WAIT_IN_MS) {
      throw error;
    }
    logger.warn("asaas.rate_limited_retry", { path: error.path, waitInMs });
    await (options.wait ?? waitFor)(waitInMs);
    return asaasRequestOnce(options, request);
  }
}

async function asaasRequestOnce<Result>(
  options: AsaasHttpOptions,
  request: AsaasRequest<Result> & { readonly apiKey: string },
): Promise<Result> {
  const path = new URL(`${options.baseUrl}${request.path}`).pathname;
  // The query string carries reseller and parcel ids, which stay out of errors and logs.
  const response = await send(options, request, path);
  const bytes = await readBodyWithin(response, MAX_BODY_BYTES);
  if (bytes === null) {
    throw new AsaasError(`Asaas answer on ${path} is larger than ${MAX_BODY_BYTES} bytes`, {
      status: null,
    });
  }
  const body = parseJsonText(new TextDecoder().decode(bytes));
  if (!response.ok) {
    const refused = refusal(path, response.status, body);
    if (refused.rateLimited) {
      throw new AsaasRateLimitedError(refused, announcedWaitInMs(response.headers));
    }
    throw refused;
  }
  const parsed = request.schema.safeParse(body);
  if (parsed.success) {
    return parsed.data;
  }
  logger.warn("asaas.unexpected_response", {
    path,
    issues: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join(".")),
  });
  throw new AsaasError(`Unexpected Asaas answer on ${path}`, { status: null });
}
