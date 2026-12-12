import { dropEmailSignUpPassword, recordTermsAcceptance } from "@sellbridge/database/repositories";
import { database } from "@/lib/server/database.ts";
import { logger } from "@sellbridge/shared/logger";
import { AppError } from "@sellbridge/shared/errors";
import { parseSignUpBody } from "@/lib/server/sign-up-body.ts";

/**
 * Google linking into an e-mail sign-up proves the mailbox; the password may still be whoever
 * registered the address first, so it goes before the Google session opens.
 */
export async function dropPasswordWhenGoogleLinks(account: {
  userId: string;
  providerId: string;
}): Promise<void> {
  if (account.providerId === "credential") {
    return;
  }
  if (await dropEmailSignUpPassword(database, account.userId)) {
    logger.info("auth.email_sign_up_password_dropped", {
      userId: account.userId,
      providerId: account.providerId,
    });
  }
}

/** The terms box ticked on /cadastro, stored with version and date once the account exists. */
export async function recordSignUpTerms(userId: string, body: unknown): Promise<void> {
  const parsed = parseSignUpBody(body);
  if (!parsed.success) {
    // `guardAccountRoutes` refuses this body before the account is created.
    logger.error("terms.sign_up_body_invalid", { userId });
    throw new AppError("VALIDATION", "Não foi possível guardar o aceite dos termos.");
  }
  try {
    await recordTermsAcceptance(database, userId, parsed.data.acceptedTermsVersion);
  } catch (error) {
    // The account already exists: failing here would only hide it from the person.
    // `needsTermsAcceptance` asks the terms again after the first sign-in.
    logger.error("terms.sign_up_record_failed", { userId, error });
    return;
  }
  logger.info("terms.accepted", { userId, version: parsed.data.acceptedTermsVersion });
}
