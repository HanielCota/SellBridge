import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRateLimitStore } from "@/lib/server/auth-rate-limit";
import { AI_COSTS_MAX_TRIES, isUnlockTokenValid } from "./ai-costs-lock";

const logs = vi.hoisted(() => ({
  info: vi.fn<(event: string, fields: object) => void>(),
  warn: vi.fn<(event: string, fields: object) => void>(),
}));
vi.mock("@sellbridge/shared/logger", () => ({ logger: logs }));

const { attemptAiCostsUnlock } = await import("./ai-costs-unlock.server");

const secret = "a-test-secret-with-more-than-32-characters";
const owner = { userId: "user-1", sessionId: "session-1" };
const now = new Date("2026-12-07T15:00:00Z");

function attempt(
  typedPassword: string,
  store = createMemoryRateLimitStore(() => now.getTime()),
  configuredPassword: string | null = "test-pass",
) {
  return attemptAiCostsUnlock({
    typedPassword,
    configuredPassword: configuredPassword === null ? undefined : configuredPassword,
    owner,
    now,
    secret,
    consumeTry: (key, rule) => store.consume(key, rule),
  });
}

beforeEach(() => {
  logs.info.mockClear();
  logs.warn.mockClear();
});

describe("attemptAiCostsUnlock", () => {
  it("unlocks with the right password and gives a token for this sign-in", async () => {
    const outcome = await attempt("test-pass");

    expect(outcome.status).toBe("unlocked");
    const token = outcome.status === "unlocked" ? outcome.token : undefined;
    expect(isUnlockTokenValid(token, owner, now, secret)).toBe(true);
  });

  it("refuses a wrong password", async () => {
    const outcome = await attempt("wrong");

    expect(outcome).toEqual({ status: "wrong_password" });
  });

  it("stays locked when production has no password set", async () => {
    const outcome = await attempt("test-pass", undefined, null);

    expect(outcome).toEqual({ status: "not_configured" });
  });

  it("blocks the account after too many tries, even with the right password", async () => {
    const store = createMemoryRateLimitStore(() => now.getTime());
    for (let tries = 0; tries < AI_COSTS_MAX_TRIES; tries += 1) {
      await attempt("wrong", store);
    }

    const outcome = await attempt("test-pass", store);

    expect(outcome).toEqual({ status: "too_many_tries", retryAfterSeconds: 15 * 60 });
  });

  it("logs the outcome and the account but never the typed value", async () => {
    await attempt("typed-secret-value");

    expect(logs.warn).toHaveBeenCalledWith("admin.ai_costs_unlock", {
      userId: "user-1",
      outcome: "wrong_password",
    });
    expect(JSON.stringify(logs.warn.mock.calls)).not.toContain("typed-secret-value");
  });
});
