/** What the sign-in guard reads from the account behind a new session. */
export interface EmailConfirmationState {
  readonly emailVerified: boolean;
  readonly emailConfirmationRequired: boolean;
}

/**
 * An e-mail and password sign-up gets no session before its link is opened, and the link itself
 * opens none, so opening it never lands anyone in an account someone else registered. An admin's
 * visit ("Entrar como cliente") is not the customer signing in and passes; accounts from before
 * the rule keep signing in.
 */
export function mustConfirmBeforeSession(
  account: EmailConfirmationState,
  isAdminVisit: boolean,
): boolean {
  if (isAdminVisit) {
    return false;
  }
  return account.emailConfirmationRequired && !account.emailVerified;
}

/**
 * What a new sign-up with an address that already has an account sends. Still waiting for its
 * link, the account gets the link again: "you already have an account, sign in" would only lead
 * to a sign-in that asks for the link anyway.
 */
export function existingAccountSignUpEmail(
  account: EmailConfirmationState,
): "confirmation_link" | "existing_account" {
  if (mustConfirmBeforeSession(account, false)) {
    return "confirmation_link";
  }
  return "existing_account";
}

const SEND_COOLDOWN_IN_MS = 60_000;
const MAX_TRACKED_ADDRESSES = 1_000;

/**
 * Lets one confirmation link per address go out per minute. Kept in memory and capped: a restart
 * only allows one extra e-mail, and the oldest addresses are dropped when the cap is reached.
 * `release` forgets a try that sent nothing, so the next sign-in says what really happens.
 */
export function createSendCooldown() {
  const lastSentAt = new Map<string, number>();
  return {
    tryStart(email: string, nowInMs: number): boolean {
      const key = email.trim().toLowerCase();
      const previous = lastSentAt.get(key);
      if (previous !== undefined && nowInMs - previous < SEND_COOLDOWN_IN_MS) {
        return false;
      }
      lastSentAt.delete(key);
      if (lastSentAt.size >= MAX_TRACKED_ADDRESSES) {
        const oldest = lastSentAt.keys().next();
        if (oldest.done !== true) {
          lastSentAt.delete(oldest.value);
        }
      }
      lastSentAt.set(key, nowInMs);
      return true;
    },
    release(email: string): void {
      lastSentAt.delete(email.trim().toLowerCase());
    },
  };
}
