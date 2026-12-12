import { isPendingTeamInvite } from "@sellbridge/database/repositories";
import { APIError, isAPIError } from "better-auth/api";
import { database } from "@/lib/server/database.ts";
import { renderActionEmail } from "@sellbridge/shared/email-layout";
import { environment } from "@/lib/server/environment.ts";
import { type EmailAccount, emailDailyCapResetsAt } from "@sellbridge/shared/mailer";
import { sendEmail } from "@/lib/server/mailer.ts";
import { findFirstOrganizationId } from "@/lib/server/membership.ts";
import { logger } from "@sellbridge/shared/logger";
import { teamInviteEmail } from "@/features/admin/team-invite-email.ts";
import {
  CONFIRMATION_CALLBACK_URL,
  type ConfirmationLinkOutcome,
  EMAIL_DAILY_LIMIT_CODE,
  EMAIL_NOT_CONFIRMED_CODE,
} from "@/features/auth/sign-in-error.ts";
import { CONFIRMATION_LINK_LIFETIME_TEXT } from "@/features/auth/confirmation-link.ts";
import {
  createSendCooldown,
  type EmailConfirmationState,
  existingAccountSignUpEmail,
  mustConfirmBeforeSession,
} from "@/lib/server/email-confirmation.ts";
import { findAuthIdentity } from "@sellbridge/database/repositories/auth-identity";
import { impersonatorOf } from "./session-activity.server";

type SendLink = (email: string, callbackURL: string) => Promise<void>;

/** The customer an account e-mail is about; a failed lookup only costs the link on Problemas. */
async function emailAccountOf(userId: string): Promise<EmailAccount> {
  try {
    return { userId, tenantId: await findFirstOrganizationId(userId) };
  } catch (error) {
    logger.warn("email.account_lookup_failed", { userId, error });
    return { userId, tenantId: null };
  }
}

export async function sendResetPasswordEmail({
  user,
  url,
}: {
  user: { id: string; email: string };
  url: string;
}) {
  // A team invite (item 28.a) sends the same link, worded as a welcome.
  if (await isPendingTeamInvite(database, user.id)) {
    await sendEmail({
      to: user.email,
      category: "account_access",
      account: await emailAccountOf(user.id),
      ...renderActionEmail(teamInviteEmail(url), environment.APP_URL),
    });
    return;
  }
  const email = renderActionEmail(
    {
      subject: "Redefinir sua senha do SellBridge",
      preview: "Crie uma nova senha para entrar no SellBridge. O link vale por 1 hora.",
      heading: "Crie uma nova senha",
      paragraphs: [
        "Recebemos um pedido para definir uma nova senha na sua conta do SellBridge.",
        "O botão abaixo vale por 1 hora.",
      ],
      actionLabel: "Criar nova senha",
      actionUrl: url,
      footnote: "Se você não pediu uma nova senha, pode ignorar este e-mail.",
    },
    environment.APP_URL,
  );
  await sendEmail({
    to: user.email,
    category: "account_access",
    account: await emailAccountOf(user.id),
    ...email,
  });
}

export async function sendVerificationEmail({
  user,
  url,
}: {
  user: { id: string; email: string };
  url: string;
}) {
  const email = renderActionEmail(
    {
      subject: "Confirme seu e-mail no SellBridge",
      preview: `Falta só confirmar o seu e-mail. O link vale por ${CONFIRMATION_LINK_LIFETIME_TEXT}.`,
      heading: "Confirme o seu e-mail",
      paragraphs: [
        "Falta só um passo para confirmar o e-mail da sua conta no SellBridge.",
        `O botão abaixo vale por ${CONFIRMATION_LINK_LIFETIME_TEXT}.`,
      ],
      actionLabel: "Confirmar e-mail",
      actionUrl: url,
      footnote: "Se você não criou uma conta no SellBridge, pode ignorar este e-mail.",
    },
    environment.APP_URL,
  );
  try {
    await sendEmail({
      to: user.email,
      category: "account_sign_up",
      account: await emailAccountOf(user.id),
      ...email,
    });
  } catch (error) {
    throw confirmationEmailRefusal(error);
  }
}

/**
 * The daily cap reaches the person as its own code, so "send again" and the sign-in can say a new
 * link only goes out tomorrow. Only an unconfirmed account gets this far, never an unknown address.
 */
function confirmationEmailRefusal(error: unknown): unknown {
  if (emailDailyCapResetsAt(error) === null) {
    return error;
  }
  return new APIError("TOO_MANY_REQUESTS", {
    code: EMAIL_DAILY_LIMIT_CODE,
    message: "Hoje já mandamos o máximo de e-mails para este endereço.",
  });
}

function isEmailDailyLimitRefusal(error: unknown): boolean {
  return isAPIError(error) && error.body?.code === EMAIL_DAILY_LIMIT_CODE;
}

/**
 * A sign-up with an address that already has an account answers like a new one, so the page never
 * tells which e-mails exist; the mailbox owner learns it here instead.
 */
export async function sendExistingAccountEmail(
  sendLink: SendLink,
  { user }: { user: { id: string; email: string } },
) {
  const confirmation = await readEmailConfirmation(user.id);
  if (confirmation !== null && existingAccountSignUpEmail(confirmation) === "confirmation_link") {
    await sendConfirmationLink(sendLink, user.email);
    return;
  }
  const email = renderActionEmail(
    {
      subject: "Você já tem uma conta no SellBridge",
      preview: "Este e-mail já tem uma conta. Entre com ele ou crie uma nova senha.",
      heading: "Você já tem uma conta",
      paragraphs: [
        "Alguém tentou criar uma conta no SellBridge com este e-mail, que já tem uma conta.",
        "Se foi você, entre com seu e-mail e senha. Esqueceu a senha? Na tela de entrar, toque em “Esqueceu a senha?”.",
      ],
      actionLabel: "Entrar no SellBridge",
      actionUrl: new URL("/login", environment.APP_URL).toString(),
      footnote: "Se não foi você, pode ignorar este e-mail. Sua conta continua como estava.",
    },
    environment.APP_URL,
  );
  await sendEmail({
    to: user.email,
    category: "account_sign_up",
    account: await emailAccountOf(user.id),
    ...email,
  });
}

async function readEmailConfirmation(userId: string): Promise<EmailConfirmationState | null> {
  return findAuthIdentity(database, userId);
}

const confirmationLinkCooldown = createSendCooldown();

/** The refusal below must happen even when the mailer is down: the failure is only logged. */
async function sendConfirmationLink(
  sendLink: SendLink,
  email: string,
): Promise<ConfirmationLinkOutcome> {
  // Server calls skip Better Auth's rate limit, so repeated sign-ins must not flood the mailbox.
  if (!confirmationLinkCooldown.tryStart(email, Date.now())) {
    logger.info("auth.confirmation_link_cooling_down");
    return "recently_sent";
  }
  try {
    await sendLink(email, CONFIRMATION_CALLBACK_URL);
    return "sent";
  } catch (error) {
    confirmationLinkCooldown.release(email);
    if (isEmailDailyLimitRefusal(error)) {
      // The mailer already logged the refusal and told the team.
      return "daily_limit";
    }
    logger.error("auth.confirmation_link_failed", { error });
    return "failed";
  }
}

/**
 * Better Auth only creates a session after the password was checked, so this answer tells
 * nothing to someone guessing which e-mails exist. The person gets a new link with it.
 */
export async function refuseUnconfirmedSession(
  sendLink: SendLink,
  session: { userId: string },
): Promise<void> {
  const account = await findAuthIdentity(database, session.userId);
  if (account === null) {
    return;
  }
  if (!mustConfirmBeforeSession(account, impersonatorOf(session) !== null)) {
    return;
  }
  const confirmationLink = await sendConfirmationLink(sendLink, account.email);
  logger.info("auth.session_waits_for_email_confirmation", {
    userId: session.userId,
    confirmationLink,
  });
  throw new APIError("FORBIDDEN", {
    code: EMAIL_NOT_CONFIRMED_CODE,
    message: "Confirme seu e-mail para entrar.",
    confirmationLink,
  });
}
