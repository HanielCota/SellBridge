import { internalPathSchema } from "@sellbridge/shared/schemas";
import { CONFIRMATION_CALLBACK_URL } from "@/features/auth/sign-in-error";

const SIGN_IN_PATH = "/login";
const SITE_ORIGIN = "https://sellbridge.invalid";

/** Above the sign-in while the confirmation waits for the account's password. */
export const CONFIRMATION_PASSWORD_NOTICE =
  "Para confirmar seu e-mail, entre com a senha que você criou no cadastro.";

/**
 * Where the confirmation link sends the person instead of confirming on its own: the sign-in,
 * showing the confirmation notice while the token stays in an HTTP-only cookie.
 * A callback that is not this site's sign-in falls back to the usual one.
 */
export function confirmationLandingUrl(callbackURL: string | undefined): string {
  const internal = internalPathSchema.parse(callbackURL);
  const landing = new URL(internal ?? CONFIRMATION_CALLBACK_URL, SITE_ORIGIN);
  if (landing.pathname !== SIGN_IN_PATH) {
    return confirmationLandingUrl(CONFIRMATION_CALLBACK_URL);
  }
  landing.searchParams.set("confirmacao", "true");
  return `${landing.pathname}${landing.search}`;
}
