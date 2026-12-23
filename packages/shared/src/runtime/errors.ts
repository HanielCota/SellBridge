export type AppErrorCode =
  | "NOT_FOUND"
  | "VALIDATION"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "CONFLICT"
  | "EXTERNAL_PROVIDER"
  | "EXTERNAL_PROVIDER_AUTH"
  | "CONFIGURATION"
  /** Too many requests from the same account in a short time (HTTP 429). */
  | "RATE_LIMITED";

/** Extra, optional information attached to an error (composition instead of subclasses). */
export interface AppErrorDetails {
  /** Whether trying the same operation again can succeed (rate limit, timeout, 5xx). */
  readonly retryable?: boolean;
  /** When a refused operation may pass again (a daily allowance that is used up). */
  readonly retryAt?: Date;
  /** HTTP status returned by an external provider, when there was one. */
  readonly status?: number | null;
  /** Field-level validation problems. */
  readonly issues?: readonly string[];
  /** The marketplace closed or deleted the item: it can never be updated again. */
  readonly listingEnded?: boolean;
  /** The order the reseller already has for the sale being typed again. */
  readonly existingOrderId?: string;
}

/**
 * The only error class of the application. Kinds of errors are expressed by `code`
 * and `details` (composition), not by subclasses. Extending the built-in `Error` is
 * required so that stack traces and `throw` semantics keep working.
 */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly userMessage: string;
  readonly details: AppErrorDetails;

  constructor(
    code: AppErrorCode,
    userMessage: string,
    options: { details?: AppErrorDetails; cause?: unknown } = {},
  ) {
    super(userMessage, { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.userMessage = userMessage;
    this.details = options.details ?? {};
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

export function hasErrorCode(value: unknown, code: AppErrorCode): value is AppError {
  return isAppError(value) && value.code === code;
}

export function notFoundError(message: string): AppError {
  return new AppError("NOT_FOUND", message);
}

export function validationError(message: string, issues: readonly string[] = []): AppError {
  return new AppError("VALIDATION", message, { details: { issues } });
}

export function unauthorizedError(message = "Você precisa estar autenticado"): AppError {
  return new AppError("UNAUTHORIZED", message);
}

export function forbiddenError(message = "Você não tem permissão para esta ação"): AppError {
  return new AppError("FORBIDDEN", message);
}

export function conflictError(message: string, details: AppErrorDetails = {}): AppError {
  return new AppError("CONFLICT", message, { details });
}

export function rateLimitedError(message: string): AppError {
  return new AppError("RATE_LIMITED", message, { details: { retryable: true } });
}

export function configurationError(message: string): AppError {
  return new AppError("CONFIGURATION", message);
}

/** The message safe to show the user: the AppError's own, or the given fallback otherwise. */
export function userMessageOr(error: unknown, fallback: string): string {
  if (isAppError(error)) {
    return error.userMessage;
  }
  return fallback;
}
