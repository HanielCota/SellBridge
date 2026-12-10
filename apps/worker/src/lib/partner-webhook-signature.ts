import { createHmac } from "node:crypto";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Wait after the 1st to 5th failed attempt (contract, section 3): 6 attempts in about 9 hours. */
export const PARTNER_RETRY_DELAYS_MILLISECONDS: readonly number[] = [
  MINUTE,
  5 * MINUTE,
  30 * MINUTE,
  2 * HOUR,
  6 * HOUR,
];

export const PARTNER_MAX_ATTEMPTS = PARTNER_RETRY_DELAYS_MILLISECONDS.length + 1;

/** When to try again after `attemptsMade` attempts, or null when they ran out. */
export function nextPartnerAttemptAt(attemptsMade: number, now: Date): Date | null {
  if (attemptsMade >= PARTNER_MAX_ATTEMPTS) {
    return null;
  }
  const delay = PARTNER_RETRY_DELAYS_MILLISECONDS[Math.max(attemptsMade, 1) - 1];
  if (delay === undefined) {
    return null;
  }
  return new Date(now.getTime() + delay);
}

/** `SellBridge-Signature`: `v1=` + hex HMAC-SHA256 of `${eventId}.${timestamp}.${rawBody}`. */
export function signPartnerEvent(input: {
  secret: string;
  eventId: string;
  timestampInSeconds: number;
  rawBody: string;
}): string {
  const digest = createHmac("sha256", input.secret)
    .update(`${input.eventId}.${input.timestampInSeconds}.${input.rawBody}`)
    .digest("hex");
  return `v1=${digest}`;
}
