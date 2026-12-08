import { describe, expect, it } from "vitest";
import {
  AI_COSTS_UNLOCK_SECONDS,
  createUnlockToken,
  isUnlockTokenValid,
  passwordMatches,
} from "./ai-costs-lock";

const secret = "a-test-secret-with-more-than-32-characters";
const owner = { userId: "user-1", sessionId: "session-1" };
const now = new Date("2026-12-07T15:00:00Z");

describe("passwordMatches", () => {
  it("accepts the configured password, ignoring spaces around what was typed", () => {
    expect(passwordMatches("  test-pass  ", "test-pass")).toBe(true);
  });

  it("rejects a different password, a prefix and an empty one", () => {
    expect(passwordMatches("test-pasS", "test-pass")).toBe(false);
    expect(passwordMatches("test", "test-pass")).toBe(false);
    expect(passwordMatches("", "test-pass")).toBe(false);
  });
});

describe("unlock token", () => {
  it("keeps the tab open for the same account and sign-in before it expires", () => {
    const token = createUnlockToken(owner, now, secret);
    const almostExpired = new Date(now.getTime() + AI_COSTS_UNLOCK_SECONDS * 1_000 - 1);

    expect(isUnlockTokenValid(token, owner, almostExpired, secret)).toBe(true);
  });

  it("locks again once the unlock time is over", () => {
    const token = createUnlockToken(owner, now, secret);
    const expired = new Date(now.getTime() + AI_COSTS_UNLOCK_SECONDS * 1_000);

    expect(isUnlockTokenValid(token, owner, expired, secret)).toBe(false);
  });

  it("does not open for another sign-in or another account", () => {
    const token = createUnlockToken(owner, now, secret);

    expect(isUnlockTokenValid(token, { ...owner, sessionId: "session-2" }, now, secret)).toBe(
      false,
    );
    expect(isUnlockTokenValid(token, { ...owner, userId: "user-2" }, now, secret)).toBe(false);
  });

  it("rejects a token with a pushed expiry, a forged signature or no value", () => {
    const token = createUnlockToken(owner, now, secret);
    const [expiresAt, signature] = token.split(".");
    const later = `${Number(expiresAt) + 60_000}.${signature}`;

    expect(isUnlockTokenValid(later, owner, now, secret)).toBe(false);
    expect(isUnlockTokenValid(`${expiresAt}.forged`, owner, now, secret)).toBe(false);
    expect(
      isUnlockTokenValid(createUnlockToken(owner, now, "other-secret"), owner, now, secret),
    ).toBe(false);
    expect(isUnlockTokenValid(undefined, owner, now, secret)).toBe(false);
    expect(isUnlockTokenValid("garbage", owner, now, secret)).toBe(false);
  });
});
