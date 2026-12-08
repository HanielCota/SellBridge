/** What the sign-in form reads from a failed Better Auth call. */
export interface SignInFailure {
  readonly status: number;
  readonly code?: string | undefined;
}

/** A sign-in request that never got an answer (offline, connection dropped). */
export const NO_RESPONSE = 0;
const TOO_MANY_REQUESTS = 429;
const FIRST_SERVER_ERROR = 500;

const WRONG_CREDENTIALS = "E-mail ou senha incorretos.";

/**
 * Where the confirmation link lands: the sign-in, which then opens the account's setup. The link
 * opens no session, so neither a mail scanner that fetches it nor whoever opens it enters an
 * account someone else may have registered with this address.
 */
export const CONFIRMATION_CALLBACK_URL = "/login?emailConfirmado=true&redirect=%2Fonboarding";

/** What the sign-in reads from the address the confirmation link redirected to. */
export interface ConfirmationLinkArrival {
  readonly emailConfirmado?: boolean | undefined;
  /** Better Auth's code when the link was expired, invalid or for a removed account. */
  readonly error?: string | undefined;
}

export interface ConfirmationLinkNotice {
  readonly confirmed: boolean;
  readonly message: string;
}

/** The notice above the sign-in after the confirmation link, or null for any other visit. */
export function confirmationLinkNotice(
  arrival: ConfirmationLinkArrival,
): ConfirmationLinkNotice | null {
  if (arrival.emailConfirmado !== true) {
    return null;
  }
  if (arrival.error !== undefined) {
    return {
      confirmed: false,
      message:
        "Este link venceu ou já foi usado. Entre com seu e-mail e senha: se ainda faltar confirmar, enviamos um link novo.",
    };
  }
  return { confirmed: true, message: "E-mail confirmado. Entre com seu e-mail e senha." };
}

/** Better Auth's code for an account that must confirm its e-mail before it gets a session. */
export const EMAIL_NOT_CONFIRMED_CODE = "EMAIL_NOT_VERIFIED";

/**
 * The password was right but the e-mail is not confirmed yet: the login shows the notice with the
 * new link instead of an error. The server only answers this after checking the password.
 */
export function isUnconfirmedEmail(failure: SignInFailure): boolean {
  return failure.code === EMAIL_NOT_CONFIRMED_CODE;
}

/** The code a refused send carries when the address already got today's most confirmation e-mails. */
export const EMAIL_DAILY_LIMIT_CODE = "EMAIL_DAILY_LIMIT";

/** What became of the link the sign-in tried to send to an account still to be confirmed. */
export type ConfirmationLinkOutcome = "sent" | "recently_sent" | "daily_limit" | "failed";

const CONFIRMATION_LINK_OUTCOMES: ReadonlySet<string> = new Set<ConfirmationLinkOutcome>([
  "sent",
  "recently_sent",
  "daily_limit",
  "failed",
]);

function isConfirmationLinkOutcome(value: unknown): value is ConfirmationLinkOutcome {
  return typeof value === "string" && CONFIRMATION_LINK_OUTCOMES.has(value);
}

/** The outcome the server put on the "confirm your e-mail" refusal; without one, a link went. */
export function confirmationLinkOutcomeOf(failure: object): ConfirmationLinkOutcome {
  const outcome = "confirmationLink" in failure ? failure.confirmationLink : undefined;
  if (isConfirmationLinkOutcome(outcome)) {
    return outcome;
  }
  return "sent";
}

/** "Send again" was refused because the address already got today's most e-mails. */
export function isEmailDailyLimit(failure: SignInFailure): boolean {
  return failure.code === EMAIL_DAILY_LIMIT_CODE;
}

/** Why "send again" did not send, for every case but the daily limit, which has its own notice. */
export function resendFailureMessage(failure: { readonly status: number }): string {
  if (failure.status === TOO_MANY_REQUESTS) {
    return "Você pediu vários links seguidos. Espere 1 minuto e peça de novo.";
  }
  return "Não foi possível reenviar o e-mail. Tente de novo em instantes.";
}

/** Codes Better Auth only returns once the password was right, so naming them reveals nothing. */
const MESSAGE_BY_CODE: Readonly<Record<string, string>> = {
  BANNED_USER: "Esta conta está bloqueada. Fale com o suporte para entender o motivo.",
};

/**
 * The sign-in, sign-up and reset-link limits last minutes (auth-rate-limit.ts), so the person is
 * told to wait that long instead of the form's usual "try again" advice.
 */
export function tooManyAttemptsMessage(failure: { readonly status: number }): string | null {
  if (failure.status !== TOO_MANY_REQUESTS) {
    return null;
  }
  return "Muitas tentativas seguidas. Espere alguns minutos e tente de novo.";
}

/**
 * The sign-in form's message. A wrong e-mail and a wrong password stay one message, so the form
 * never tells which accounts exist; too many attempts, a blocked account and an unreachable
 * server get their own, instead of all reading as a wrong password.
 */
export function signInErrorMessage(failure: SignInFailure): string {
  const waitMessage = tooManyAttemptsMessage(failure);
  if (waitMessage !== null) {
    return waitMessage;
  }

  if (failure.status === NO_RESPONSE || failure.status >= FIRST_SERVER_ERROR) {
    return "Não foi possível entrar agora. Confira sua conexão e tente de novo.";
  }

  return MESSAGE_BY_CODE[failure.code ?? ""] ?? WRONG_CREDENTIALS;
}

/**
 * The confirmation link's landing for a sign-up that started somewhere else (a supplier invite):
 * after the sign-in the person goes back there instead of the account's setup.
 */
export function confirmationCallbackUrl(redirect: string | undefined): string {
  if (redirect === undefined) {
    return CONFIRMATION_CALLBACK_URL;
  }
  return `/login?emailConfirmado=true&redirect=${encodeURIComponent(redirect)}`;
}
