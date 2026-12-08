import { logger } from "@sellbridge/shared/logger";
import type { RateLimitDecision, RateLimitRule } from "@sellbridge/shared/redis-rate-limit-store";
import {
  AI_COSTS_MAX_TRIES,
  AI_COSTS_TRY_WINDOW_SECONDS,
  createUnlockToken,
  passwordMatches,
} from "./ai-costs-lock";

const TRY_RULE: RateLimitRule = { window: AI_COSTS_TRY_WINDOW_SECONDS, max: AI_COSTS_MAX_TRIES };

export type AiCostsUnlockOutcome =
  | { readonly status: "unlocked"; readonly token: string }
  | { readonly status: "wrong_password" }
  | { readonly status: "too_many_tries"; readonly retryAfterSeconds: number }
  | { readonly status: "not_configured" };

interface AiCostsUnlockInput {
  readonly typedPassword: string;
  /** `ADMIN_AI_COSTS_PASSWORD`; undefined when production has not set it. */
  readonly configuredPassword: string | undefined;
  readonly owner: { readonly userId: string; readonly sessionId: string };
  readonly now: Date;
  readonly secret: string;
  readonly consumeTry: (key: string, rule: RateLimitRule) => Promise<RateLimitDecision>;
}

/**
 * One password try on the AI costs tab. Every try counts against the account, so the limit also
 * holds when the guess happens to be right; the typed value is never logged.
 */
export async function attemptAiCostsUnlock(
  input: AiCostsUnlockInput,
): Promise<AiCostsUnlockOutcome> {
  const { userId } = input.owner;
  if (input.configuredPassword === undefined) {
    logger.warn("admin.ai_costs_unlock", { userId, outcome: "not_configured" });
    return { status: "not_configured" };
  }
  const decision = await input.consumeTry(`ai-costs:${userId}`, TRY_RULE);
  if (!decision.allowed) {
    const retryAfterSeconds = decision.retryAfter ?? AI_COSTS_TRY_WINDOW_SECONDS;
    logger.warn("admin.ai_costs_unlock", { userId, outcome: "too_many_tries" });
    return { status: "too_many_tries", retryAfterSeconds };
  }
  if (!passwordMatches(input.typedPassword, input.configuredPassword)) {
    logger.warn("admin.ai_costs_unlock", { userId, outcome: "wrong_password" });
    return { status: "wrong_password" };
  }
  logger.info("admin.ai_costs_unlock", { userId, outcome: "unlocked" });
  return { status: "unlocked", token: createUnlockToken(input.owner, input.now, input.secret) };
}

/** What the browser gets back: the token stays on the server, inside the cookie. */
export type AiCostsUnlockAnswer =
  Exclude<AiCostsUnlockOutcome, { status: "unlocked" }> | { readonly status: "unlocked" };
