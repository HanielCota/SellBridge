import { promoteVerifiedOwner } from "@sellbridge/database/repositories";
import { type AdminAccessAccount, type AdminAccessSteps } from "@/lib/server/admin-promotion.ts";
import { database } from "@/lib/server/database.ts";
import { environment } from "@/lib/server/environment.ts";
import { logger } from "@sellbridge/shared/logger";
import { findAuthIdentity } from "@sellbridge/database/repositories/auth-identity";

export function isAdminEmail(email: string): boolean {
  return environment.ADMIN_EMAILS.includes(email.toLowerCase());
}

/**
 * Admin is granted only to an ADMIN_EMAILS address whose ownership is proven: verified by the
 * provider (Google) at sign-up, or later through the verification link or a Google sign-in that
 * links to the account. Otherwise anyone could register an admin address that has not signed up
 * yet. `settleAdminAccess` reads this on every sign-in to decide between link and promotion.
 */
async function findAdminAccessAccount(userId: string): Promise<AdminAccessAccount | null> {
  return findAuthIdentity(database, userId);
}

interface AdminMessages {
  verify(email: string): Promise<void>;
  reset(email: string): Promise<void>;
}

async function sendAdminVerificationEmail(messages: AdminMessages, email: string): Promise<void> {
  try {
    await messages.verify(email);
  } catch (error) {
    logger.error("auth.admin_verification_email_failed", { error });
  }
}

/**
 * Proving the mailbox doesn't prove who set the sign-in methods: a password or a social login may
 * belong to whoever registered the address first. The promotion drops them all with every session
 * (`promoteVerifiedOwner`); the owner sets a new password through the reset link, or signs in with
 * Google again.
 */
async function promoteAdmin(
  messages: AdminMessages,
  user: { id: string; email: string },
): Promise<void> {
  const promotion = await promoteVerifiedOwner(database, user.id);
  if (!promotion.promoted) {
    return;
  }
  logger.info("auth.admin_promoted", { userId: user.id, hadPassword: promotion.hadPassword });
  if (!promotion.hadPassword) {
    return;
  }
  try {
    await messages.reset(user.email);
  } catch (error) {
    logger.error("auth.admin_password_reset_failed", { error });
  }
}

/** The user row was written and the mailbox is proven: the address on the list becomes admin. */
export async function promoteVerifiedAdmin(
  messages: AdminMessages,
  user: {
    id: string;
    email: string;
    emailVerified: boolean;
  },
): Promise<void> {
  if (!user.emailVerified || !isAdminEmail(user.email)) {
    return;
  }
  await promoteAdmin(messages, { id: user.id, email: user.email });
}

export function adminAccessSteps(messages: AdminMessages): AdminAccessSteps {
  return {
    findAccount: findAdminAccessAccount,
    isAdminAddress: isAdminEmail,
    sendVerificationEmail: (email) => sendAdminVerificationEmail(messages, email),
    promote: async ({ userId, email }) => promoteAdmin(messages, { id: userId, email }),
  };
}
