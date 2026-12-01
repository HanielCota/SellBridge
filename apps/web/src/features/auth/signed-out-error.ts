import { type AppErrorCode, hasErrorCode, isAppError } from "@sellbridge/shared/errors";

/**
 * Refusals that the same request gets again on a second try: asking twice only doubles the
 * load and the error reports. A network failure or an outage at a provider may pass on retry.
 */
const REFUSAL_CODES: ReadonlySet<AppErrorCode> = new Set<AppErrorCode>([
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "VALIDATION",
  "CONFLICT",
  "CONFIGURATION",
  "EXTERNAL_PROVIDER_AUTH",
  "RATE_LIMITED",
]);

/** How many times a failed query is asked again when the failure may pass. */
const QUERY_RETRIES = 1;

/**
 * The server refused the call because nobody is signed in (or a support visit ended). Server
 * function errors reach the browser as `AppError` through `appErrorTransport`.
 */
export function isSignedOutError(error: unknown): boolean {
  return hasErrorCode(error, "UNAUTHORIZED");
}

/** `retry` for every query: once for what may pass, never for a refusal. */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (isAppError(error) && REFUSAL_CODES.has(error.code)) {
    return false;
  }
  return failureCount < QUERY_RETRIES;
}
