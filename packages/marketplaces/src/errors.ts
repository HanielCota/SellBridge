import { AppError, hasErrorCode, userMessageOr } from "@sellbridge/shared/errors";
import { type RefusalFixer, refusalFixerSchema } from "@sellbridge/shared/refusal-fixers";

/**
 * Failure reported by a marketplace. `retryable` tells the queue whether trying again
 * can succeed (rate limit, timeout, 5xx) or not (invalid data, revoked token).
 */
export function marketplaceError(
  message: string,
  options: {
    retryable: boolean;
    status?: number | null;
    cause?: unknown;
    /** Codes the marketplace gave for the refusal (Mercado Livre's `cause[].code`). */
    causes?: readonly string[];
    /** The provider's own words for what is wrong with the data (Bling's `error.fields[].msg`). */
    issues?: readonly string[];
    /** Who has to act on the refusal, when it is the supplier's data or the title. */
    fixedBy?: RefusalFixer | null;
    /**
     * What to tell the person once the queue stops retrying a retryable failure: the main
     * message may promise a retry that no longer happens.
     */
    exhaustedMessage?: string;
  },
): AppError {
  return new AppError("EXTERNAL_PROVIDER", message, {
    details: {
      retryable: options.retryable,
      status: options.status ?? null,
      ...(options.exhaustedMessage === undefined
        ? {}
        : { exhaustedMessage: options.exhaustedMessage }),
      ...(options.fixedBy === undefined || options.fixedBy === null
        ? {}
        : { fixedBy: options.fixedBy }),
      ...(options.causes === undefined ? {} : { causes: [...options.causes] }),
      ...(options.issues === undefined || options.issues.length === 0
        ? {}
        : { issues: [...options.issues] }),
    },
    cause: options.cause,
  });
}

/** Why a marketplace refused a label that may print later: it has not released it yet. */
export const LABEL_NOT_READY_CAUSE = "label_not_ready";

/** The step a label not ready yet waits on, beside `LABEL_NOT_READY_CAUSE`, for support. */
export const LABEL_WAIT_STEP_CAUSES = {
  tracking_number: "label_waits_tracking_number",
  document_processing: "label_waits_document",
} as const;

/** An existing Mercado Livre order has no shipment associated with it yet. */
export const SHIPMENT_NOT_AVAILABLE_CAUSE = "shipment_not_available";

/**
 * The marketplace is still deciding a cancellation or return request: the order keeps its last
 * confirmed state, and the marketplace notifies again once it decides.
 */
export const ORDER_UNDER_REVIEW_CAUSE = "order_under_review";
/** Beside `ORDER_UNDER_REVIEW_CAUSE` when what is under review is a return, not a cancellation. */
export const RETURN_UNDER_REVIEW_CAUSE = "return_under_review";

/**
 * The marketplace refused because the app lacks the functional permission for the resource
 * (Mercado Livre's "Permissões funcionais": PA_UNAUTHORIZED_RESULT_FROM_POLICIES, HTTP 403).
 */
export const APP_PERMISSION_MISSING_CAUSE = "app_permission_missing";

export function isAppPermissionMissing(value: unknown): boolean {
  return hasMarketplaceCause(value, APP_PERMISSION_MISSING_CAUSE);
}

/** Whether the failure is an order whose cancellation or return the marketplace is deciding. */
export function isOrderUnderReview(value: unknown): boolean {
  return hasMarketplaceCause(value, ORDER_UNDER_REVIEW_CAUSE);
}

/** Whether the failure is an order whose return, not cancellation, the marketplace is deciding. */
export function isReturnUnderReview(value: unknown): boolean {
  return hasMarketplaceCause(value, RETURN_UNDER_REVIEW_CAUSE);
}

/**
 * The item was closed or deleted on the marketplace: updating it can never succeed again, so the
 * publication ends and a new item has to be published.
 */
export function marketplaceListingEndedError(
  message: string,
  options: { status: number | null; cause?: unknown },
): AppError {
  return new AppError("EXTERNAL_PROVIDER", message, {
    details: { retryable: false, status: options.status, listingEnded: true },
    cause: options.cause,
  });
}

export function isMarketplaceListingEndedError(value: unknown): value is AppError {
  return hasErrorCode(value, "EXTERNAL_PROVIDER") && value.details.listingEnded === true;
}

/** The stored token is no longer accepted; the store must be reconnected. */
export function marketplaceAuthError(
  message = "A loja perdeu a conexão com o SellBridge. Conecte a loja de novo em Lojas.",
): AppError {
  return new AppError("EXTERNAL_PROVIDER_AUTH", message, {
    details: { retryable: false, status: 401 },
  });
}

export function isMarketplaceError(value: unknown): value is AppError {
  return hasErrorCode(value, "EXTERNAL_PROVIDER") || hasErrorCode(value, "EXTERNAL_PROVIDER_AUTH");
}

export function isMarketplaceAuthError(value: unknown): value is AppError {
  return hasErrorCode(value, "EXTERNAL_PROVIDER_AUTH");
}

/** Unknown failures (bugs, network blips) get the benefit of the doubt and are retried. */
export function isRetryableError(value: unknown): boolean {
  if (!isMarketplaceError(value)) {
    return true;
  }
  return value.details.retryable ?? false;
}

/**
 * The marketplace answered for good (an order outside what we can store, a resource that no
 * longer exists): retrying gets the same answer. Auth failures are not final, so reconnecting
 * the store still brings the order in.
 */
export function isFinalMarketplaceAnswer(value: unknown): boolean {
  if (isMarketplaceAuthError(value) || isRetryableError(value)) {
    return false;
  }

  return isMarketplaceError(value);
}

/** Whether a marketplace refusal carries this cause code (see `marketplaceError`'s `causes`). */
export function hasMarketplaceCause(value: unknown, cause: string): boolean {
  if (!isMarketplaceError(value)) {
    return false;
  }
  const causes: unknown = Reflect.get(value.details, "causes");
  return Array.isArray(causes) && causes.includes(cause);
}

/** The provider's own words for a refusal (see `marketplaceError`'s `issues`); else empty. */
export function marketplaceIssues(value: unknown): string[] {
  if (!isMarketplaceError(value)) {
    return [];
  }
  const issues: unknown = Reflect.get(value.details, "issues");
  if (!Array.isArray(issues)) {
    return [];
  }
  return issues.filter((issue): issue is string => typeof issue === "string");
}

/**
 * The message to store when the queue gives up on a failure: the error's `exhaustedMessage` once
 * retries ran out, else its own message (or `fallback` for an unknown error).
 */
export function finalFailureMessage(
  value: unknown,
  options: { retriesRanOut: boolean; fallback: string },
): string {
  const message = userMessageOr(value, options.fallback);
  if (!options.retriesRanOut || !isMarketplaceError(value)) {
    return message;
  }
  const exhausted: unknown = Reflect.get(value.details, "exhaustedMessage");
  return typeof exhausted === "string" && exhausted.trim() !== "" ? exhausted : message;
}

/** Who has to act on a marketplace refusal (see `marketplaceError`'s `fixedBy`); else null. */
export function refusalFixedBy(value: unknown): RefusalFixer | null {
  if (!isMarketplaceError(value)) {
    return null;
  }
  const parsed = refusalFixerSchema.safeParse(Reflect.get(value.details, "fixedBy"));
  return parsed.success ? parsed.data : null;
}
