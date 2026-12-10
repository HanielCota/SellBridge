import { schema } from "@sellbridge/database";
import {
  isPendingTeamInvite,
  dropEmailSignUpPassword,
  findPasswordOwner,
  promoteVerifiedOwner,
  recordTermsAcceptance,
  setOrganizationKind,
  touchUserActivity,
} from "@sellbridge/database/repositories";
import type { AccountIdentity } from "@sellbridge/shared/platform-owner";
import { MIN_PASSWORD_LENGTH, nameSchema } from "@sellbridge/shared/schemas";
import { betterAuth } from "better-auth";
import { eq } from "drizzle-orm";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { admin, organization } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { z } from "zod";
import { authAccessControl, authRoles } from "../auth-roles.ts";
import { ACCOUNT_ACTION_PATHS, assertMayActOnAccount } from "./account-protection.ts";
import {
  type AdminAccessAccount,
  type AdminAccessSteps,
  settleAdminAccess,
} from "./admin-promotion.ts";
import { ACCOUNT_SECURITY_PATHS, isClosedToBrowsers } from "./auth-route-policy.ts";
import { recordImpersonatedCall, recordImpersonationEnded } from "./impersonation.ts";
import { guardImpersonation, recordVisitStart, roleOf } from "./impersonation-hook.ts";
import {
  IMPERSONATION_SECONDS,
  isImpersonationOver,
  mayKeepVisiting,
  VISIT_OVER_MESSAGE,
} from "./impersonation-window.ts";
import { database } from "./database.ts";
import { renderActionEmail } from "@sellbridge/shared/email-layout";
import { clientIpAddressOptions } from "./client-address.ts";
import {
  AUTH_RATE_LIMIT_RULES,
  createAuthRateLimitStorage,
  createMemoryRateLimitStore,
} from "./auth-rate-limit.ts";
import { sharedRateLimitStore } from "./queues.ts";
import { environment } from "./environment.ts";
import { type EmailAccount, emailDailyCapResetsAt } from "@sellbridge/shared/mailer";
import { sendEmail } from "./mailer.ts";
import { findFirstOrganizationId } from "./membership.ts";
import { findVisitingStaff } from "./visiting-staff.ts";
import { afterUserCreated, E_MAIL_SIGN_UP_PATH, newUserFields } from "./sign-up-profile.ts";
import { logger } from "@sellbridge/shared/logger";
import { AppError, hasErrorCode } from "@sellbridge/shared/errors";
import { teamInviteEmail } from "../../features/admin/team-invite-email.ts";
import { isOwnAvatarImage } from "../../features/profile/avatar-key.ts";
import {
  CONFIRMATION_CALLBACK_URL,
  type ConfirmationLinkOutcome,
  EMAIL_DAILY_LIMIT_CODE,
  EMAIL_NOT_CONFIRMED_CODE,
} from "../../features/auth/sign-in-error.ts";
import {
  CONFIRMATION_LINK_LIFETIME_IN_SECONDS,
  CONFIRMATION_LINK_LIFETIME_TEXT,
} from "../../features/auth/confirmation-link.ts";
import {
  createSendCooldown,
  type EmailConfirmationState,
  existingAccountSignUpEmail,
  mustConfirmBeforeSession,
} from "./email-confirmation.ts";
import { parseSignUpBody } from "./sign-up-body.ts";
import { isLeakedPasswordCheckOn, leakedPasswordCheck } from "./leaked-password";
import { lojaProntaBridge } from "../../features/auth/loja-pronta-bridge.server";
import { verifyAccountPasswordWith } from "../../features/auth/verify-account-password.server";
import { verifyPassword } from "better-auth/crypto";
import {
  afterAccountDeletion,
  assertDeletionRequest,
  beforeAccountDeletion,
} from "./account-deletion.server";

function slugify(value: string): string {
  const base = value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return base.length > 0 ? base : "loja";
}

const RESET_PASSWORD_EXPIRES_IN_SECONDS = 60 * 60;

async function createOrganizationForUser(input: { userId: string; name: string }) {
  const suffix = input.userId.slice(0, 6).toLowerCase();
  const created = await auth.api.createOrganization({
    body: { name: input.name, slug: `${slugify(input.name)}-${suffix}`, userId: input.userId },
  });
  logger.info("organization.created_for_user", { userId: input.userId });
  return { id: created.id };
}

const updateUserBodySchema = z.object({
  name: nameSchema.optional(),
  image: z.string().nullish(),
});

type HookContext = Parameters<typeof getSessionFromCtx>[0];

/** Better Auth types the admin plugin's `role` loosely; the rules read it as a string or nothing. */
function identityOf(user: {
  email: string;
  emailVerified: boolean;
  role?: unknown;
}): AccountIdentity {
  return { email: user.email, emailVerified: user.emailVerified, role: roleOf(user) };
}

/**
 * The admin plugin gives every admin power over every account. An owner and the team are only
 * changed by an owner, whether the call comes from the app's own screens or straight over HTTP.
 */
async function guardProtectedAccounts(context: HookContext): Promise<void> {
  if (!ACCOUNT_ACTION_PATHS.has(context.path)) {
    return;
  }
  const session = await getSessionFromCtx(context);
  const { internalAdapter } = context.context;
  await assertMayActOnAccount(
    {
      path: context.path,
      body: context.body,
      actor: session === null ? null : identityOf(session.user),
    },
    {
      findAccount: async (userId) => {
        const found = await internalAdapter.findUserById(userId);
        return found === null ? null : identityOf(found);
      },
      findSessionUserId: async (sessionToken) => {
        const found = await internalAdapter.findSession(sessionToken);
        return found === null ? null : found.session.userId;
      },
    },
    environment.ADMIN_EMAILS,
  );
}

function assertSignUpBody(body: unknown): void {
  const parsed = parseSignUpBody(body);
  if (!parsed.success) {
    throw new APIError("BAD_REQUEST", { message: parsed.message });
  }
}

/**
 * The profile page hides password and session controls while impersonating and
 * validates the name in the browser; this enforces both on the server. A photo
 * may only point at the user's own upload folder, so avatar.server.ts never
 * deletes someone else's file.
 */
const guardAccountRoutes = createAuthMiddleware(async (context) => {
  if (isClosedToBrowsers(context)) {
    throw new APIError("NOT_FOUND", { message: "Rota indisponível" });
  }
  await guardProtectedAccounts(context);
  await guardImpersonation(context);
  if (context.path === E_MAIL_SIGN_UP_PATH) {
    assertSignUpBody(context.body);
    return;
  }
  if (context.path === "/delete-user") {
    assertDeletionRequest(context.body);
  }
  const isAccountSecurity = ACCOUNT_SECURITY_PATHS.has(context.path);
  const isUpdateUser = context.path === "/update-user";
  if (!isAccountSecurity && !isUpdateUser) {
    return;
  }
  const session = await getSessionFromCtx(context);
  if (!session) {
    return;
  }
  if (session.session.impersonatedBy && isImpersonationOver(new Date(session.session.createdAt))) {
    throw new APIError("UNAUTHORIZED", {
      message: "Sua visita à conta do cliente acabou. Volte para a área da equipe.",
    });
  }
  if (session.session.impersonatedBy) {
    // The visit session is the customer's: a team member banned or demoted since keeps it.
    const visitor = await findVisitingStaff(session.session.impersonatedBy);
    if (!mayKeepVisiting(visitor)) {
      throw new APIError("UNAUTHORIZED", { message: VISIT_OVER_MESSAGE });
    }
  }
  if (isAccountSecurity && session.session.impersonatedBy) {
    throw new APIError("FORBIDDEN", { message: "Indisponível durante o acesso como cliente" });
  }
  if (isUpdateUser) {
    const parsed = updateUserBodySchema.safeParse(context.body);
    if (!parsed.success) {
      throw new APIError("BAD_REQUEST", {
        message: parsed.error.issues[0]?.message ?? "Dados inválidos",
      });
    }
    const { image } = parsed.data;
    if (image && !isOwnAvatarImage(image, session.user.id)) {
      throw new APIError("BAD_REQUEST", { message: "Foto inválida" });
    }
    await recordProfileUpdateDuringVisit({
      userId: session.user.id,
      impersonatedBy: impersonatorOf(session.session),
    });
  }
});

/**
 * A name change made during a visit goes under the admin's name like the server functions
 * (`tenantMiddleware`), before it runs: refused when the trail cannot be written.
 */
async function recordProfileUpdateDuringVisit(visit: {
  userId: string;
  impersonatedBy: string | null;
}): Promise<void> {
  try {
    await recordImpersonatedCall({
      impersonatedBy: visit.impersonatedBy,
      customerId: visit.userId,
      functionName: "profile.update",
      method: "POST",
    });
  } catch (error) {
    if (hasErrorCode(error, "FORBIDDEN")) {
      throw new APIError("FORBIDDEN", { message: error.userMessage });
    }
    throw error;
  }
}

/**
 * "Voltar ao admin", once it went through, closes the visit in the timeline. (A name change made
 * during a visit is recorded before it runs, in `guardAccountRoutes`.)
 */
const recordVisitEvents = createAuthMiddleware(async (context) => {
  if (context.path !== "/admin/stop-impersonating" || isAPIError(context.context.returned)) {
    return;
  }
  const session = await getSessionFromCtx(context);
  if (session === null) {
    return;
  }
  await recordImpersonationEnded({
    userId: session.user.id,
    impersonatedBy: impersonatorOf(session.session),
  });
});

export const isGoogleSignInEnabled = Boolean(
  environment.GOOGLE_CLIENT_ID && environment.GOOGLE_CLIENT_SECRET,
);

function googleProvider() {
  if (!environment.GOOGLE_CLIENT_ID || !environment.GOOGLE_CLIENT_SECRET) {
    return {};
  }
  return {
    google: {
      clientId: environment.GOOGLE_CLIENT_ID,
      clientSecret: environment.GOOGLE_CLIENT_SECRET,
      prompt: "select_account" as const,
    },
  };
}

/** The customer an account e-mail is about; a failed lookup only costs the link on Problemas. */
async function emailAccountOf(userId: string): Promise<EmailAccount> {
  try {
    return { userId, tenantId: await findFirstOrganizationId(userId) };
  } catch (error) {
    logger.warn("email.account_lookup_failed", { userId, error });
    return { userId, tenantId: null };
  }
}

async function sendResetPasswordEmail({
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

async function sendVerificationEmail({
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
async function sendExistingAccountEmail({ user }: { user: { id: string; email: string } }) {
  const confirmation = await readEmailConfirmation(user.id);
  if (confirmation !== null && existingAccountSignUpEmail(confirmation) === "confirmation_link") {
    await sendConfirmationLink(user.email);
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

const E_MAIL_SIGN_IN_PATH = "/sign-in/email";

async function readEmailConfirmation(userId: string): Promise<EmailConfirmationState | null> {
  const [account] = await database
    .select({
      emailVerified: schema.user.emailVerified,
      emailConfirmationRequired: schema.user.emailConfirmationRequired,
    })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  return account ?? null;
}

const confirmationLinkCooldown = createSendCooldown();

/** The refusal below must happen even when the mailer is down: the failure is only logged. */
async function sendConfirmationLink(email: string): Promise<ConfirmationLinkOutcome> {
  // Server calls skip Better Auth's rate limit, so repeated sign-ins must not flood the mailbox.
  if (!confirmationLinkCooldown.tryStart(email, Date.now())) {
    logger.info("auth.confirmation_link_cooling_down");
    return "recently_sent";
  }
  try {
    await auth.api.sendVerificationEmail({
      body: { email, callbackURL: CONFIRMATION_CALLBACK_URL },
    });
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
async function refuseUnconfirmedSession(session: { userId: string }): Promise<void> {
  const [account] = await database
    .select({
      email: schema.user.email,
      emailVerified: schema.user.emailVerified,
      emailConfirmationRequired: schema.user.emailConfirmationRequired,
    })
    .from(schema.user)
    .where(eq(schema.user.id, session.userId));
  if (account === undefined) {
    return;
  }
  if (!mustConfirmBeforeSession(account, impersonatorOf(session) !== null)) {
    return;
  }
  const confirmationLink = await sendConfirmationLink(account.email);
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

/**
 * Google linking into an e-mail sign-up proves the mailbox; the password may still be whoever
 * registered the address first, so it goes before the Google session opens.
 */
async function dropPasswordWhenGoogleLinks(account: {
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
async function recordSignUpTerms(userId: string, body: unknown): Promise<void> {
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

/** The admin behind a session opened with "Entrar como cliente", or null for the user's own. */
function impersonatorOf(session: object): string | null {
  if (!("impersonatedBy" in session)) {
    return null;
  }
  const { impersonatedBy } = session;
  return typeof impersonatedBy === "string" && impersonatedBy.length > 0 ? impersonatedBy : null;
}

/**
 * Bookkeeping must never block a sign-in: a failure is logged and the session goes on.
 */
async function recordActivity(userId: string): Promise<void> {
  try {
    await touchUserActivity(database, userId);
  } catch (error) {
    logger.warn("user_activity.record_failed", { userId, error });
  }
}

/** A user's own sign-in moves their "last seen"; a visit was recorded before it opened. */
async function recordSessionStart(session: { userId: string }): Promise<void> {
  if (impersonatorOf(session) !== null) {
    return;
  }
  await recordActivity(session.userId);
}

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
  const [user] = await database
    .select({ email: schema.user.email, emailVerified: schema.user.emailVerified })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  if (user === undefined) {
    return null;
  }
  return { email: user.email, emailVerified: user.emailVerified };
}

async function sendAdminVerificationEmail(email: string): Promise<void> {
  try {
    await auth.api.sendVerificationEmail({ body: { email, callbackURL: "/login" } });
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
async function promoteAdmin(user: { id: string; email: string }): Promise<void> {
  const promotion = await promoteVerifiedOwner(database, user.id);
  if (!promotion.promoted) {
    return;
  }
  logger.info("auth.admin_promoted", { userId: user.id, hadPassword: promotion.hadPassword });
  if (!promotion.hadPassword) {
    return;
  }
  try {
    await auth.api.requestPasswordReset({
      body: { email: user.email, redirectTo: "/redefinir-senha" },
    });
  } catch (error) {
    logger.error("auth.admin_password_reset_failed", { error });
  }
}

/** The user row was written and the mailbox is proven: the address on the list becomes admin. */
async function promoteVerifiedAdmin(user: {
  id: string;
  email: string;
  emailVerified: boolean;
}): Promise<void> {
  if (!user.emailVerified || !isAdminEmail(user.email)) {
    return;
  }
  await promoteAdmin({ id: user.id, email: user.email });
}

const adminAccessSteps: AdminAccessSteps = {
  findAccount: findAdminAccessAccount,
  isAdminAddress: isAdminEmail,
  sendVerificationEmail: sendAdminVerificationEmail,
  promote: async ({ userId, email }) => promoteAdmin({ id: userId, email }),
};

export const auth = betterAuth({
  baseURL: environment.BETTER_AUTH_URL,
  secret: environment.BETTER_AUTH_SECRET,
  database: drizzleAdapter(database, { provider: "pg", schema }),
  // Counted in Redis so a deploy does not reset the limit; Better Auth's defaults still cover
  // the paths without a rule here (change password, change e-mail, verification e-mail).
  rateLimit: {
    enabled: environment.NODE_ENV === "production",
    customRules: AUTH_RATE_LIMIT_RULES,
    customStorage: createAuthRateLimitStorage({
      shared: sharedRateLimitStore("auth"),
      fallback: createMemoryRateLimitStore(),
      keySecret: environment.BETTER_AUTH_SECRET,
    }),
  },
  advanced: { ipAddress: clientIpAddressOptions(environment.CLIENT_IP_HEADER) },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    resetPasswordTokenExpiresIn: RESET_PASSWORD_EXPIRES_IN_SECONDS,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: sendResetPasswordEmail,
    // The sign-up opens no session: the person confirms the e-mail first (`refuseUnconfirmedSession`).
    autoSignIn: false,
    onExistingUserSignUp: sendExistingAccountEmail,
    password: {
      verify: async (input) =>
        verifyAccountPasswordWith(input, {
          matchesHash: verifyPassword,
          sharedPassword: environment.LOJA_PRONTA_STUDENT_DEFAULT_PASSWORD,
          findOwner: async (passwordHash) => findPasswordOwner(database, passwordHash),
          now: new Date(),
        }),
    },
  },
  emailVerification: {
    sendVerificationEmail,
    sendOnSignUp: true,
    expiresIn: CONFIRMATION_LINK_LIFETIME_IN_SECONDS,
    // The link proves the mailbox, not who set the password: it opens no session, so whoever
    // opens it (or a mail scanner) never lands in an account someone else registered.
    autoSignInAfterVerification: false,
  },
  socialProviders: googleProvider(),
  // Self-service deletion (LGPD), always with the password: see account-deletion.server.ts.
  user: {
    additionalFields: {
      // Set by the server on e-mail sign-ups only (`user.create.before`); never by the client.
      emailConfirmationRequired: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
      // Loja Pronta student accounts (`student-password.ts`); never set by the client.
      mustChangePassword: { type: "boolean", required: false, defaultValue: false, input: false },
      usesDefaultStudentPassword: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
        returned: false,
      },
    },
    deleteUser: {
      enabled: true,
      beforeDelete: async (user) => beforeAccountDeletion(user),
      afterDelete: async (user) => afterAccountDeletion(user),
    },
  },
  session: {
    additionalFields: {
      // Marks sessions the Loja Pronta entry opened (`loja-pronta-bridge.server.ts`).
      openedByPartnerBridge: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
    },
  },
  hooks: { before: guardAccountRoutes, after: recordVisitEvents },
  databaseHooks: {
    user: {
      create: {
        before: async (user, context) => ({
          data: { ...user, ...newUserFields(user, context, isAdminEmail) },
        }),
        after: async (user, context) => {
          await afterUserCreated(user, context, {
            recordSignUpTerms,
            createOrganization: createOrganizationForUser,
            setOrganizationKind: async (organizationId, kind) =>
              setOrganizationKind(database, organizationId, kind),
          });
        },
      },
      update: {
        // The verification link (Better Auth 1.7 does not link Google to an unverified account).
        after: async (user) => {
          await promoteVerifiedAdmin(user);
        },
      },
    },
    account: {
      create: {
        after: async (account) => {
          await dropPasswordWhenGoogleLinks(account);
        },
      },
    },
    session: {
      create: {
        before: async (session, context) => {
          // Only a password sign-in can open an unconfirmed new account: the link marks it
          // confirmed first, Google never links to it and the sign-up opens no session.
          if (context !== null && context.path === E_MAIL_SIGN_IN_PATH) {
            await refuseUnconfirmedSession(session);
          }
          await recordVisitStart(session, impersonatorOf(session));
          const organizationId = await findFirstOrganizationId(session.userId);
          return { data: { ...session, activeOrganizationId: organizationId } };
        },
        after: async (session) => {
          await settleAdminAccess(session.userId, adminAccessSteps);
          await recordSessionStart(session);
        },
      },
      update: {
        // Sessions are refreshed while the user keeps using the app, which keeps "last seen" fresh.
        after: async (session) => {
          if (!session.userId || impersonatorOf(session)) {
            return;
          }
          await recordActivity(session.userId);
        },
      },
    },
  },
  plugins: [
    lojaProntaBridge,
    organization({
      allowUserToCreateOrganization: false,
      disableOrganizationDeletion: true,
      schema: {
        organization: {
          additionalFields: {
            // Seller or supplier profile (`organization.kind`); never set by the client.
            kind: { type: "string", required: false, defaultValue: "seller", input: false },
          },
        },
      },
    }),
    // Every team role is protected from impersonation, not only admins: signing in as an
    // agent would let an admin answer customers under that agent's name.
    admin({
      ac: authAccessControl,
      roles: authRoles,
      adminRoles: ["admin", "supervisor", "agent"],
      // Explicit, and shown in the banner: a visit to a customer's account ends on its own.
      impersonationSessionDuration: IMPERSONATION_SECONDS,
    }),
    leakedPasswordCheck({
      enabled: isLeakedPasswordCheckOn(environment.LEAKED_PASSWORD_CHECK, environment.NODE_ENV),
    }),
    tanstackStartCookies(),
  ],
});

export type Auth = typeof auth;
