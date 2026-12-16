import { logger } from "@sellbridge/shared/logger";
import { verifyJWT } from "better-auth/crypto";
import { z } from "zod";
import { CONFIRMATION_LINK_LIFETIME_IN_SECONDS } from "@/features/auth/confirmation-link";

export const CONFIRMATION_COOKIE = "signup_confirmation";
export const CONFIRMATION_COOKIE_ATTRIBUTES = {
  httpOnly: true,
  sameSite: "lax",
  path: "/api/auth/sign-in/email",
  maxAge: CONFIRMATION_LINK_LIFETIME_IN_SECONDS,
} as const;

/** Keep the token within a browser cookie's practical size limit. */
const MAX_CONFIRMATION_TOKEN_LENGTH = 3_800;

/** A sign-up confirmation token; the e-mail change tokens carry `updateTo` and go their own way. */
const signUpConfirmationSchema = z.object({
  email: z.string().min(1),
  updateTo: z.never().optional(),
});

/**
 * The e-mail a valid sign-up confirmation token proves, lower-cased, or null for an expired,
 * forged or e-mail change token.
 */
export async function confirmedEmailOf(
  token: string | null | undefined,
  secret: string,
): Promise<string | null> {
  if (token === null || token === undefined || token === "") {
    return null;
  }
  if (token.length > MAX_CONFIRMATION_TOKEN_LENGTH) {
    return null;
  }
  const payload = await verifyJWT(token, secret);
  const parsed = signUpConfirmationSchema.safeParse(payload);
  if (!parsed.success) {
    return null;
  }
  return parsed.data.email.toLowerCase();
}

interface SignInAccount {
  readonly id: string;
  readonly email: string;
  readonly emailVerified: boolean;
}

interface ConfirmOnSignInInput {
  readonly token: string | undefined;
  readonly secret: string;
  /** Called only after Better Auth checked the password, for the account signing in. */
  readonly findAccount: () => Promise<SignInAccount | null>;
  readonly markConfirmed: (userId: string) => Promise<void>;
}

/**
 * The confirmation link only proves the mailbox; the password proves who registered. The account
 * is confirmed when both meet: a password sign-in carrying the link's token for its own e-mail.
 * Whoever registered someone else's address never gets the owner's token, and the owner never
 * knows the stranger's password, so neither can confirm that account alone.
 */
export async function confirmEmailOnSignIn(input: ConfirmOnSignInInput): Promise<void> {
  const email = await confirmedEmailOf(input.token, input.secret);
  if (email === null) {
    return;
  }
  const account = await input.findAccount();
  if (account === null || account.emailVerified) {
    return;
  }
  if (account.email.toLowerCase() !== email) {
    return;
  }
  await input.markConfirmed(account.id);
  logger.info("auth.email_confirmed_on_sign_in", { userId: account.id });
}
