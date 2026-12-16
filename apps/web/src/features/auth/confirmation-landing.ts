import { internalPathSchema } from "@sellbridge/shared/schemas";
import { CONFIRMATION_CALLBACK_URL } from "@/features/auth/sign-in-error";

/** The header the sign-in carries the confirmation link's token in. */
export const CONFIRMATION_TOKEN_HEADER = "x-email-confirmation";

/** The sign-in's search parameter holding the confirmation link's token. */
export const CONFIRMATION_TOKEN_PARAMETER = "confirmacao";

/** Better Auth's tokens are a few hundred characters; anything far longer is not one. */
export const MAX_CONFIRMATION_TOKEN_LENGTH = 4_096;

const SIGN_IN_PATH = "/login";
const SITE_ORIGIN = "https://sellbridge.invalid";

/** Above the sign-in while the confirmation waits for the account's password. */
export const CONFIRMATION_PASSWORD_NOTICE =
  "Para confirmar seu e-mail, entre com a senha que você criou no cadastro.";

/**
 * Where the confirmation link sends the person instead of confirming on its own: the sign-in,
 * carrying the token, so only whoever knows the account's password completes the confirmation.
 * A callback that is not this site's sign-in falls back to the usual one.
 */
export function confirmationLandingUrl(callbackURL: string | undefined, token: string): string {
  const internal = internalPathSchema.parse(callbackURL);
  const landing = new URL(internal ?? CONFIRMATION_CALLBACK_URL, SITE_ORIGIN);
  if (landing.pathname !== SIGN_IN_PATH) {
    return confirmationLandingUrl(CONFIRMATION_CALLBACK_URL, token);
  }
  landing.searchParams.set(CONFIRMATION_TOKEN_PARAMETER, token);
  return `${landing.pathname}${landing.search}`;
}
