import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** How long one correct password keeps the tab open, inside the same sign-in. */
export const AI_COSTS_UNLOCK_SECONDS = 30 * 60;
/** Wrong or right, at most this many tries per account in the window below. */
export const AI_COSTS_MAX_TRIES = 5;
export const AI_COSTS_TRY_WINDOW_SECONDS = 15 * 60;

const MILLISECONDS_PER_SECOND = 1_000;
const UNLOCK_PURPOSE = "admin-ai-costs-unlock";

interface UnlockOwner {
  readonly userId: string;
  readonly sessionId: string;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Compares in constant time; hashing first gives both sides the same length. */
export function passwordMatches(typed: string, expected: string): boolean {
  return timingSafeEqual(digest(typed.trim()), digest(expected));
}

function signature(owner: UnlockOwner, expiresAtMs: number, secret: string): string {
  return createHmac("sha256", secret)
    .update(`${UNLOCK_PURPOSE}|${owner.userId}|${owner.sessionId}|${expiresAtMs}`)
    .digest("hex");
}

/** The cookie value: expiry and a signature tied to this account and this sign-in. */
export function createUnlockToken(owner: UnlockOwner, now: Date, secret: string): string {
  const expiresAtMs = now.getTime() + AI_COSTS_UNLOCK_SECONDS * MILLISECONDS_PER_SECOND;
  return `${expiresAtMs}.${signature(owner, expiresAtMs, secret)}`;
}

/** True only for an unexpired token signed for this account and this same sign-in. */
export function isUnlockTokenValid(
  token: string | undefined,
  owner: UnlockOwner,
  now: Date,
  secret: string,
): boolean {
  if (token === undefined || token === "") {
    return false;
  }
  const [expiresAtText, givenSignature] = token.split(".");
  if (expiresAtText === undefined || givenSignature === undefined) {
    return false;
  }
  const expiresAtMs = Number(expiresAtText);
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= now.getTime()) {
    return false;
  }
  const expected = Buffer.from(signature(owner, expiresAtMs, secret), "utf8");
  const given = Buffer.from(givenSignature, "utf8");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
