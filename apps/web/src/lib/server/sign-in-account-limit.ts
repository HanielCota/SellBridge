import type { RateLimitDecision, RateLimitRule } from "@sellbridge/shared/redis-rate-limit-store";
import { APIError } from "better-auth/api";

const FIFTEEN_MINUTES_IN_SECONDS = 15 * 60;
const E_MAIL_SIGN_IN_PATH = "/sign-in/email";
const MAX_EMAIL_LENGTH = 320;

/**
 * Per e-mail, on top of the per-address rules in auth-rate-limit.ts: tries spread over many
 * addresses still stop. Same size as the per-address rule, so a person on one device meets
 * neither sooner than today.
 */
export const SIGN_IN_PER_ACCOUNT_RULE: RateLimitRule = {
  window: FIFTEEN_MINUTES_IN_SECONDS,
  max: 10,
};

/** The same words as the per-address limit (`tooManyAttemptsMessage`). */
const TOO_MANY_ATTEMPTS_MESSAGE =
  "Muitas tentativas seguidas. Espere alguns minutos e tente de novo.";

interface CountingStore {
  consume(key: string, rule: RateLimitRule): Promise<RateLimitDecision>;
}

interface SignInAccountLimitInput {
  /** Hashes its keys before storage (`createAuthRateLimitStorage`). */
  readonly storage: CountingStore;
  /** Follows Better Auth's own `rateLimit.enabled`. */
  readonly enabled: boolean;
}

/** The e-mail the sign-in is for, as Better Auth compares it; null when the body has none. */
export function signInEmailOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("email" in body)) {
    return null;
  }
  const { email } = body;
  if (typeof email !== "string") {
    return null;
  }
  const normalized = email.trim().toLowerCase();
  if (normalized === "" || normalized.length > MAX_EMAIL_LENGTH) {
    return null;
  }
  return normalized;
}

/**
 * Counts every e-mail sign-in by its address, whether the account exists or not, so the refusal
 * never tells which e-mails have an account.
 *
 * @throws {APIError} TOO_MANY_REQUESTS once the e-mail used up `SIGN_IN_PER_ACCOUNT_RULE`.
 */
export function createSignInAccountLimit(input: SignInAccountLimitInput) {
  return async function limitSignInPerAccount(path: string, body: unknown): Promise<void> {
    if (!input.enabled || path !== E_MAIL_SIGN_IN_PATH) {
      return;
    }
    const email = signInEmailOf(body);
    if (email === null) {
      return;
    }
    const decision = await input.storage.consume(
      `sign-in-account:${email}`,
      SIGN_IN_PER_ACCOUNT_RULE,
    );
    if (decision.allowed) {
      return;
    }
    const retryAfter = String(decision.retryAfter ?? SIGN_IN_PER_ACCOUNT_RULE.window);
    throw new APIError(
      "TOO_MANY_REQUESTS",
      { message: TOO_MANY_ATTEMPTS_MESSAGE },
      { "X-Retry-After": retryAfter },
    );
  };
}
