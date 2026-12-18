import {
  type DeveloperApiRequestRecord,
  recordDeveloperApiRequest,
} from "@sellbridge/database/repositories";
import type { DeveloperScope } from "@sellbridge/shared/developer-api";
import { logger } from "@sellbridge/shared/logger";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  problemFromError,
  problemResponse,
  proceed,
  type StepResult,
} from "@/features/public-api/problem";
import type { RateLimitHeaders } from "@/features/public-api/rate-limit.server";
import {
  jsonResponse,
  parseJson,
  parsePart,
  readBody,
} from "@/features/public-api/request-steps.server";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import {
  authenticateDeveloperKey,
  type DeveloperCaller,
  requireDeveloperScope,
} from "./developer-authenticate.server";
import { limitDeveloperAddress } from "./developer-address-limit.server";
import { enforceDeveloperRateLimit } from "./developer-rate-limit.server";
import { describeDeveloperUse } from "./developer-usage";

/** Field paths only, never values: stored data can be personal. A list endpoint can fail per row. */
const LOGGED_ISSUE_PATHS_LIMIT = 10;

/** One read-only operation of the developer API, described once for the route and the manual. */
export interface DeveloperEndpoint<
  TParams extends z.ZodType,
  TQuery extends z.ZodType,
  TResponse extends z.ZodType = z.ZodType,
> {
  /** OpenAPI style, relative to /api/dev/v1: `/organizations/{organizationId}/orders`. */
  path: string;
  operationId: string;
  tag: string;
  summary: string;
  description?: string | undefined;
  /** null: any valid key may call it (`/me`). */
  scope: DeveloperScope | null;
  /** Whether a successful answer to this caller carries buyer personal data, for the usage trail. */
  sendsPersonalData?: ((caller: DeveloperCaller) => boolean) | undefined;
  params: TParams;
  query: TQuery;
  /** The whole response body (`{ data, ... }`), used for types and the manual. */
  response: TResponse;
  handle: (input: {
    caller: DeveloperCaller;
    params: z.output<TParams>;
    query: z.output<TQuery>;
    requestId: string;
    now: Date;
  }) => Promise<z.input<TResponse>>;
}

export type DeveloperBodyMethod = "POST" | "PUT" | "DELETE";

const noParams = z.object({});

/**
 * One developer operation that takes a body (POST, PUT, or DELETE with an empty body). It
 * answers 201 for POST and 200 otherwise, unless `statusOf` picks another success status.
 */
export interface DeveloperBodyEndpoint<
  TBody extends z.ZodType,
  TResponse extends z.ZodType,
  TParams extends z.ZodType = typeof noParams,
> {
  /** Defaults to POST. */
  method?: DeveloperBodyMethod;
  path: string;
  operationId: string;
  tag: string;
  summary: string;
  description?: string | undefined;
  scope: DeveloperScope;
  requiresIdempotencyKey?: boolean;
  /** A larger body limit for this endpoint, in bytes; 64 KB when left out. */
  maxBodyBytes?: number;
  /** Path parameters, as in `/accounts/{subject}/consents`; none when left out. */
  params: TParams;
  body: TBody;
  response: TResponse;
  /** The success status for this answer, e.g. 200 when the thing already existed. */
  statusOf?: (response: z.output<TResponse>) => number;
  handle: (input: {
    caller: DeveloperCaller;
    params: z.output<TParams>;
    body: z.output<TBody>;
    idempotencyKey: string | null;
    rawBody: string;
    requestId: string;
    now: Date;
  }) => Promise<z.input<TResponse>>;
}

/** A body endpoint without path parameters. */
export function defineDeveloperBodyEndpoint<TBody extends z.ZodType, TResponse extends z.ZodType>(
  endpoint: Omit<DeveloperBodyEndpoint<TBody, TResponse>, "params">,
): DeveloperBodyEndpoint<TBody, TResponse> {
  return { ...endpoint, params: noParams };
}

/** A body endpoint with path parameters, as in `/accounts/{subject}/consents`. */
export function defineDeveloperParamsBodyEndpoint<
  TParams extends z.ZodType,
  TBody extends z.ZodType,
  TResponse extends z.ZodType,
>(
  endpoint: DeveloperBodyEndpoint<TBody, TResponse, TParams>,
): DeveloperBodyEndpoint<TBody, TResponse, TParams> {
  return endpoint;
}

/** The status a body endpoint answers when the handler does not choose one. */
export function defaultBodyStatus(endpoint: { method?: DeveloperBodyMethod }): number {
  return (endpoint.method ?? "POST") === "POST" ? 201 : 200;
}

export function defineDeveloperEndpoint<
  TParams extends z.ZodType,
  TQuery extends z.ZodType,
  TResponse extends z.ZodType,
>(
  endpoint: DeveloperEndpoint<TParams, TQuery, TResponse>,
): DeveloperEndpoint<TParams, TQuery, TResponse> {
  return endpoint;
}

interface RequestBase {
  requestId: string;
  now: Date;
}

interface RouteInput {
  request: Request;
  params: Record<string, string>;
}

interface Admitted {
  caller: DeveloperCaller;
  rateLimitHeaders: RateLimitHeaders;
}

/** The outcome, and the key when it was resolved: refused calls of a known key are recorded too. */
interface Admission {
  step: StepResult<Admitted>;
  caller: DeveloperCaller | null;
}

async function admit(
  request: Request,
  scope: DeveloperScope | null,
  now: Date,
): Promise<Admission> {
  const addressAllowed = await limitDeveloperAddress(request);
  if (!addressAllowed.ok) {
    return { step: addressAllowed, caller: null };
  }
  const authenticated = await authenticateDeveloperKey(
    request.headers,
    now,
    environment.DEVELOPER_EMAILS,
    environment.LOJA_PRONTA_PARTNER_EMAIL,
  );
  if (!authenticated.ok) {
    return { step: authenticated, caller: null };
  }
  const caller = authenticated.value;
  const authorized = requireDeveloperScope(caller, scope);
  if (!authorized.ok) {
    return { step: authorized, caller };
  }
  const limited = await enforceDeveloperRateLimit(caller, now);
  if (!limited.ok) {
    return { step: limited, caller };
  }
  return { step: proceed({ caller, rateLimitHeaders: limited.value }), caller };
}

/** Runs the handler and turns its result, or its error, into the response. */
async function respond<TResponse extends z.ZodType>(
  operation: {
    operationId: string;
    response: TResponse;
    statusOf?: ((response: z.output<TResponse>) => number) | undefined;
  },
  context: { request: Request; base: RequestBase; admitted: Admitted; successStatus: number },
  execute: () => Promise<unknown>,
): Promise<Response> {
  const { request, base, admitted, successStatus } = context;
  try {
    const parsed = operation.response.safeParse(await execute());
    if (!parsed.success) {
      logger.error("developer_api.response_invalid", {
        operation: operation.operationId,
        requestId: base.requestId,
        issueCount: parsed.error.issues.length,
        issuePaths: parsed.error.issues
          .slice(0, LOGGED_ISSUE_PATHS_LIMIT)
          .map((issue) => issue.path.join(".")),
      });
      return problemResponse(
        problemFromError(parsed.error),
        base.requestId,
        admitted.rateLimitHeaders,
      );
    }
    const path = new URL(request.url).pathname;
    const state = { ...base, path, rateLimitHeaders: admitted.rateLimitHeaders };
    const status = operation.statusOf?.(parsed.data) ?? successStatus;
    return jsonResponse(state, status, parsed.data);
  } catch (error) {
    const problem = problemFromError(error);
    if (problem.status >= 500) {
      logger.error("developer_api.handler_failed", { operation: operation.operationId, error });
    }
    return problemResponse(problem, base.requestId, admitted.rateLimitHeaders);
  }
}

async function run<TParams extends z.ZodType, TQuery extends z.ZodType>(
  endpoint: DeveloperEndpoint<TParams, TQuery>,
  input: RouteInput,
  base: RequestBase,
  admitted: Admitted,
): Promise<Response> {
  const { caller, rateLimitHeaders } = admitted;
  const params = parsePart(endpoint.params, input.params, "params");
  if (!params.ok) {
    return problemResponse(params.problem, base.requestId, rateLimitHeaders);
  }
  const searchParams = Object.fromEntries(new URL(input.request.url).searchParams);
  const query = parsePart(endpoint.query, searchParams, "query");
  if (!query.ok) {
    return problemResponse(query.problem, base.requestId, rateLimitHeaders);
  }
  const context = { request: input.request, base, admitted, successStatus: 200 };
  return respond(endpoint, context, async () =>
    endpoint.handle({
      caller,
      params: params.value,
      query: query.value,
      requestId: base.requestId,
      now: base.now,
    }),
  );
}

async function runWithBody<
  TBody extends z.ZodType,
  TResponse extends z.ZodType,
  TParams extends z.ZodType,
>(
  endpoint: DeveloperBodyEndpoint<TBody, TResponse, TParams>,
  input: RouteInput,
  base: RequestBase,
  admitted: Admitted,
): Promise<Response> {
  const { request } = input;
  const { caller, rateLimitHeaders } = admitted;
  const params = parsePart(endpoint.params, input.params, "params");
  if (!params.ok) {
    return problemResponse(params.problem, base.requestId, rateLimitHeaders);
  }
  const text = await readBody(request, endpoint.maxBodyBytes);
  if (!text.ok) {
    return problemResponse(text.problem, base.requestId, rateLimitHeaders);
  }
  const json = parseJson(text.value);
  if (!json.ok) {
    return problemResponse(json.problem, base.requestId, rateLimitHeaders);
  }
  const body = parsePart(endpoint.body, json.value, "body");
  if (!body.ok) {
    return problemResponse(body.problem, base.requestId, rateLimitHeaders);
  }
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? null;
  if (endpoint.requiresIdempotencyKey && !/^[\w.:-]{8,255}$/.test(idempotencyKey ?? "")) {
    return problemResponse(
      {
        status: 400,
        code: "idempotency_key_required",
        detail: "Envie um valor de 8 a 255 caracteres no cabeçalho Idempotency-Key.",
      },
      base.requestId,
      rateLimitHeaders,
    );
  }
  const context = { request, base, admitted, successStatus: defaultBodyStatus(endpoint) };
  return respond(endpoint, context, async () =>
    endpoint.handle({
      caller,
      params: params.value,
      body: body.value,
      idempotencyKey,
      rawBody: text.value,
      requestId: base.requestId,
      now: base.now,
    }),
  );
}

/** Keep a metadata-only audit event when the database cannot store the usage record. */
async function recordUse(record: DeveloperApiRequestRecord, requestId: string): Promise<void> {
  try {
    await recordDeveloperApiRequest(database, record);
  } catch (error) {
    const { developerApiKeyId, operation, status, personalData } = record;
    const delivered = status >= 200 && status < 300;
    logger.error("developer_api.usage_not_recorded", {
      requestId,
      developerApiKeyId,
      operation,
      status,
      personalData,
      organizationId: delivered ? record.organizationId : null,
      resourceId: delivered ? record.resourceId : null,
      // The logger keeps a failed query's database code and drops the values bound to it.
      error,
    });
  }
}

/**
 * Every developer request: authenticate the key, re-check its creator, check the scope, rate
 * limit, run, then log and record the use (refused calls of a known key too).
 */
async function handleDeveloperRequest(
  operation: {
    operationId: string;
    scope: DeveloperScope | null;
    sendsPersonalData?: ((caller: DeveloperCaller) => boolean) | undefined;
  },
  input: { request: Request; params: Readonly<Record<string, string>> },
  execute: (base: RequestBase, admitted: Admitted) => Promise<Response>,
): Promise<Response> {
  const base = { requestId: randomUUID(), now: new Date() };
  const started = performance.now();
  const { step, caller } = await admit(input.request, operation.scope, base.now);
  const response = step.ok
    ? await execute(base, step.value)
    : problemResponse(step.problem, base.requestId);
  const durationMilliseconds = Math.round(performance.now() - started);
  logger.info("developer_api.request", {
    operation: operation.operationId,
    status: response.status,
    requestId: base.requestId,
    developerApiKeyId: caller?.developerApiKeyId ?? null,
    durationMilliseconds,
  });
  if (caller !== null) {
    const use = describeDeveloperUse({
      params: input.params,
      status: response.status,
      sendsPersonalData: operation.sendsPersonalData?.(caller) ?? false,
    });
    await recordUse(
      {
        developerApiKeyId: caller.developerApiKeyId,
        keyPrefix: caller.prefix,
        operation: operation.operationId,
        status: response.status,
        durationMilliseconds,
        ...use,
      },
      base.requestId,
    );
  }
  return response;
}

/** Turns a developer endpoint into a GET server route handler. */
export function developerRouteHandler<TParams extends z.ZodType, TQuery extends z.ZodType>(
  endpoint: DeveloperEndpoint<TParams, TQuery>,
) {
  return async (input: RouteInput): Promise<Response> =>
    handleDeveloperRequest(endpoint, input, async (base, admitted) =>
      run(endpoint, input, base, admitted),
    );
}

/** Turns a developer body endpoint into a POST, PUT or DELETE server route handler. */
export function developerPostRouteHandler<
  TBody extends z.ZodType,
  TResponse extends z.ZodType,
  TParams extends z.ZodType,
>(endpoint: DeveloperBodyEndpoint<TBody, TResponse, TParams>) {
  return async (input: {
    request: Request;
    params?: Record<string, string>;
  }): Promise<Response> => {
    const routeInput = { request: input.request, params: input.params ?? {} };
    return handleDeveloperRequest(endpoint, routeInput, async (base, admitted) =>
      runWithBody(endpoint, routeInput, base, admitted),
    );
  };
}
