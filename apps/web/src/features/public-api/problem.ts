import { type AppErrorCode, isAppError } from "@sellbridge/shared/errors";
import { z } from "zod";

/** Stable, machine-readable error codes of the public API; documented in the OpenAPI spec. */
export const API_ERROR_CODES = [
  "unauthorized",
  "forbidden",
  "not_found",
  "validation_failed",
  "conflict",
  "rate_limited",
  "payload_too_large",
  "idempotency_key_required",
  "idempotency_key_reused",
  "idempotency_in_progress",
  "upstream_error",
  "internal_error",
  // Partner flow (docs/marketplaces/loja-pronta-automatic-flow.md).
  "idempotency_conflict",
  "subject_conflict",
  "subject_not_found",
  "terms_version_outdated",
  "terms_not_accepted",
  "account_needs_support",
  "owner_confirmation_required",
  "return_url_not_allowed",
  "publish_authorization_missing",
  "no_connected_shop",
  "ambiguous_shop",
  "setup_in_progress",
  "nothing_to_publish",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** One invalid field: where it is (`body.priceCents`, `query.page`) and what is wrong. */
export const apiIssueSchema = z.object({ path: z.string(), message: z.string() });
export type ApiIssue = z.infer<typeof apiIssueSchema>;

export const apiProblemSchema = z.object({
  status: z.number().int(),
  code: z.enum(API_ERROR_CODES),
  detail: z.string(),
  issues: z.array(apiIssueSchema).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  /** Extra top-level members of the problem body (RFC 9457 extensions), e.g. `currentVersion`. */
  extensions: z.record(z.string(), z.unknown()).optional(),
});
export type ApiProblem = z.infer<typeof apiProblemSchema>;

const TITLES: Record<ApiErrorCode, string> = {
  unauthorized: "Chave de API ausente ou inválida",
  forbidden: "A chave não tem permissão para esta operação",
  not_found: "Recurso não encontrado",
  validation_failed: "Dados inválidos",
  conflict: "A operação conflita com o estado atual",
  rate_limited: "Limite de requisições atingido",
  payload_too_large: "Corpo da requisição grande demais",
  idempotency_key_required: "Idempotency-Key obrigatória",
  idempotency_key_reused: "Idempotency-Key usada em outra requisição",
  idempotency_in_progress: "A requisição original ainda está em andamento",
  upstream_error: "Falha num serviço externo",
  internal_error: "Erro inesperado",
  idempotency_conflict: "Idempotency-Key usada com outro corpo",
  subject_conflict: "A conta já está ligada a outra aluna",
  subject_not_found: "Aluna não encontrada",
  terms_version_outdated: "Versão dos termos desatualizada",
  terms_not_accepted: "Termos ainda não aceitos",
  account_needs_support: "A conta está com o suporte",
  owner_confirmation_required: "A dona da conta ainda não confirmou",
  return_url_not_allowed: "Endereço de retorno não permitido",
  publish_authorization_missing: "Falta a autorização de publicação",
  no_connected_shop: "Nenhuma loja Shopee ligada",
  ambiguous_shop: "Mais de uma loja Shopee ligada",
  setup_in_progress: "Já existe uma montagem em andamento",
  nothing_to_publish: "Nenhum produto para publicar",
};

/**
 * A handler error that must reach the caller with its own stable code and status, instead of the
 * generic code its `AppError` would map to.
 */
export class ApiProblemError extends Error {
  readonly problem: ApiProblem;

  constructor(problem: ApiProblem) {
    super(`API problem ${problem.code}`);
    this.name = "ApiProblemError";
    this.problem = problem;
  }
}

/** A pipeline step either produces its value or stops the request with a problem. */
export type StepResult<TValue> = { ok: true; value: TValue } | { ok: false; problem: ApiProblem };

export function proceed<TValue>(value: TValue): StepResult<TValue> {
  return { ok: true, value };
}

export function stop<TValue>(problem: ApiProblem): StepResult<TValue> {
  return { ok: false, problem };
}

const PROBLEM_BY_APP_CODE: Record<AppErrorCode, { status: number; code: ApiErrorCode }> = {
  NOT_FOUND: { status: 404, code: "not_found" },
  VALIDATION: { status: 422, code: "validation_failed" },
  UNAUTHORIZED: { status: 401, code: "unauthorized" },
  FORBIDDEN: { status: 403, code: "forbidden" },
  CONFLICT: { status: 409, code: "conflict" },
  EXTERNAL_PROVIDER: { status: 502, code: "upstream_error" },
  EXTERNAL_PROVIDER_AUTH: { status: 502, code: "upstream_error" },
  CONFIGURATION: { status: 500, code: "internal_error" },
  RATE_LIMITED: { status: 429, code: "rate_limited" },
};

/** Domain errors keep their user message; unknown errors never leak details. */
export function problemFromError(error: unknown): ApiProblem {
  if (error instanceof ApiProblemError) {
    return error.problem;
  }
  if (isAppError(error)) {
    const mapped = PROBLEM_BY_APP_CODE[error.code];
    const issues = (error.details.issues ?? []).map((message) => ({ path: "", message }));
    return { ...mapped, detail: error.userMessage, ...(issues.length > 0 ? { issues } : {}) };
  }
  return {
    status: 500,
    code: "internal_error",
    detail: "Erro inesperado do nosso lado. Tente de novo; se repetir, fale com o Suporte.",
  };
}

/** RFC 9457 problem details, plus our `code`, the `requestId` and field `issues`. */
export function problemResponse(
  problem: ApiProblem,
  requestId: string,
  headers: Readonly<Record<string, string>> = {},
): Response {
  const body = {
    // First, so an extension can never replace a standard member.
    ...problem.extensions,
    type: `https://sellbridge.dev/docs/api/errors#${problem.code}`,
    title: TITLES[problem.code],
    status: problem.status,
    code: problem.code,
    detail: problem.detail,
    requestId,
    ...(problem.issues ? { issues: problem.issues } : {}),
  };
  return new Response(JSON.stringify(body), {
    status: problem.status,
    headers: {
      ...headers,
      ...problem.headers,
      "content-type": "application/problem+json",
      "cache-control": "no-store",
      "x-request-id": requestId,
    },
  });
}
