import { isAPIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import {
  AUTH_RATE_LIMIT_RULES,
  createAuthRateLimitStorage,
  createMemoryRateLimitStore,
} from "./auth-rate-limit.ts";
import {
  createSignInAccountLimit,
  SIGN_IN_PER_ACCOUNT_RULE,
  signInEmailOf,
} from "./sign-in-account-limit.ts";

const SIGN_IN = "/sign-in/email";

function limitInMemory(enabled = true) {
  return createSignInAccountLimit({
    storage: createAuthRateLimitStorage({
      shared: createMemoryRateLimitStore(),
      fallback: createMemoryRateLimitStore(),
      keySecret: "test-secret",
    }),
    enabled,
  });
}

async function refusal(attempt: Promise<void>): Promise<unknown> {
  try {
    await attempt;
  } catch (error) {
    return error;
  }
  return null;
}

async function useUpAttempts(limit: ReturnType<typeof limitInMemory>, email: string) {
  for (let attempt = 0; attempt < SIGN_IN_PER_ACCOUNT_RULE.max; attempt += 1) {
    await limit(SIGN_IN, { email, password: `guess-${attempt}` });
  }
}

describe("createSignInAccountLimit", () => {
  it("refuses an e-mail's sign-in past the limit, whatever address the tries come from", async () => {
    const limit = limitInMemory();
    await useUpAttempts(limit, "dona@example.com");

    const error = await refusal(limit(SIGN_IN, { email: "dona@example.com", password: "x" }));

    expect(isAPIError(error)).toBe(true);
    expect(isAPIError(error) ? error.statusCode : null).toBe(429);
  });

  it("lets the owner sign in after someone used up a whole connection's limit on the e-mail", async () => {
    const limit = limitInMemory();
    const perConnection = AUTH_RATE_LIMIT_RULES[SIGN_IN]?.max ?? 0;
    for (let attempt = 0; attempt < perConnection; attempt += 1) {
      await limit(SIGN_IN, { email: "dona@example.com", password: `guess-${attempt}` });
    }

    const error = await refusal(limit(SIGN_IN, { email: "dona@example.com", password: "x" }));

    expect(perConnection).toBeGreaterThan(0);
    expect(error).toBeNull();
  });

  it("counts the same e-mail whatever its case and spaces", async () => {
    const limit = limitInMemory();
    await useUpAttempts(limit, "Dona@Example.com ");

    const error = await refusal(limit(SIGN_IN, { email: "dona@example.com", password: "x" }));

    expect(error).not.toBeNull();
  });

  it("refuses an unknown e-mail the same way, so the refusal reveals no account", async () => {
    const limit = limitInMemory();
    await useUpAttempts(limit, "ninguem@example.com");

    const error = await refusal(limit(SIGN_IN, { email: "ninguem@example.com", password: "x" }));

    expect(isAPIError(error) ? error.body?.message : null).toBe(
      "Muitas tentativas seguidas. Espere alguns minutos e tente de novo.",
    );
  });

  it("keeps other e-mails signing in", async () => {
    const limit = limitInMemory();
    await useUpAttempts(limit, "dona@example.com");

    const error = await refusal(limit(SIGN_IN, { email: "outra@example.com", password: "x" }));

    expect(error).toBeNull();
  });

  it("leaves other routes and a disabled limit alone", async () => {
    const disabled = limitInMemory(false);
    await useUpAttempts(disabled, "dona@example.com");
    const limit = limitInMemory();
    await useUpAttempts(limit, "dona@example.com");

    const disabledError = await refusal(disabled(SIGN_IN, { email: "dona@example.com" }));
    const otherRouteError = await refusal(limit("/sign-up/email", { email: "dona@example.com" }));

    expect(disabledError).toBeNull();
    expect(otherRouteError).toBeNull();
  });
});

describe("signInEmailOf", () => {
  it("reads nothing from a body without a usable e-mail", () => {
    expect(signInEmailOf(null)).toBeNull();
    expect(signInEmailOf({ email: 42 })).toBeNull();
    expect(signInEmailOf({ email: "   " })).toBeNull();
    expect(signInEmailOf({ email: `${"a".repeat(320)}@x.com` })).toBeNull();
  });
});
