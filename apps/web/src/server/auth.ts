import { schema } from "@sellbridge/database";
import { setOrganizationKind } from "@sellbridge/database/repositories";
import { MIN_PASSWORD_LENGTH } from "@sellbridge/shared/schemas";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, organization } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { authAccessControl, authRoles } from "@/lib/auth-roles.ts";
import { settleAdminAccess } from "@/lib/server/admin-promotion.ts";
import { recordVisitStart } from "@/lib/server/impersonation-hook.ts";
import { IMPERSONATION_SECONDS } from "@/lib/server/impersonation-window.ts";
import { database } from "@/lib/server/database.ts";
import { clientIpAddressOptions } from "@/lib/server/client-address.ts";
import {
  AUTH_RATE_LIMIT_RULES,
  createAuthRateLimitStorage,
  createMemoryRateLimitStore,
} from "@/lib/server/auth-rate-limit.ts";
import { sharedRateLimitStore } from "@/lib/server/queues.ts";
import { environment } from "@/lib/server/environment.ts";
import { findFirstOrganizationId } from "@/lib/server/membership.ts";
import { afterUserCreated, newUserFields } from "@/features/auth/sign-up-profile.ts";
import { logger } from "@sellbridge/shared/logger";
import { CONFIRMATION_LINK_LIFETIME_IN_SECONDS } from "@/features/auth/confirmation-link.ts";
import { isLeakedPasswordCheckOn, leakedPasswordCheck } from "@/lib/server/leaked-password";
import { lojaProntaBridge } from "@/features/auth/loja-pronta-bridge.server";
import {
  afterAccountDeletion,
  beforeAccountDeletion,
} from "@/features/profile/account-deletion.server";
import { guardAccountRoutes, recordVisitEvents } from "@/features/auth/account-guards.server";
import {
  CONFIRMATION_COOKIE,
  CONFIRMATION_COOKIE_ATTRIBUTES,
  confirmEmailOnSignIn,
} from "@/features/auth/confirmation-on-sign-in.server";
import {
  sendResetPasswordEmail,
  sendVerificationEmail,
  sendExistingAccountEmail,
  refuseUnconfirmedSession,
} from "@/features/auth/account-mail.server";
import {
  isAdminEmail,
  adminAccessSteps,
  promoteVerifiedAdmin,
} from "@/features/auth/admin-promotion.server";
import {
  recordSignUpTerms,
  dropPasswordWhenGoogleLinks,
} from "@/features/auth/registration.server";
import {
  recordActivity,
  recordSessionStart,
  impersonatorOf,
} from "@/features/auth/session-activity.server";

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

const E_MAIL_SIGN_IN_PATH = "/sign-in/email";
export { isAdminEmail };

async function sendLink(email: string, callbackURL: string): Promise<void> {
  await auth.api.sendVerificationEmail({ body: { email, callbackURL } });
}

const adminMessages = {
  verify: (email: string) => sendLink(email, "/login"),
  async reset(email: string): Promise<void> {
    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/redefinir-senha" } });
  },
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
    onExistingUserSignUp: (input) => sendExistingAccountEmail(sendLink, input),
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
          await promoteVerifiedAdmin(adminMessages, user);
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
          // Only a password sign-in can open an unconfirmed new account: it confirms the e-mail
          // when it carries the link's token, Google never links to it and the sign-up opens no
          // session.
          if (context !== null && context.path === E_MAIL_SIGN_IN_PATH) {
            const { internalAdapter, secret } = context.context;
            const cookie = context.context.createAuthCookie(
              CONFIRMATION_COOKIE,
              CONFIRMATION_COOKIE_ATTRIBUTES,
            );
            const token = context.getCookie(cookie.name) ?? undefined;
            await confirmEmailOnSignIn({
              token,
              secret,
              findAccount: async () => internalAdapter.findUserById(session.userId),
              markConfirmed: async (userId) => {
                await internalAdapter.updateUser(userId, { emailVerified: true });
              },
            });
            await refuseUnconfirmedSession(sendLink, session);
            if (token !== undefined) {
              context.setCookie(cookie.name, "", { ...cookie.attributes, maxAge: 0 });
            }
          }
          await recordVisitStart(session, impersonatorOf(session));
          const organizationId = await findFirstOrganizationId(session.userId);
          return { data: { ...session, activeOrganizationId: organizationId } };
        },
        after: async (session) => {
          await settleAdminAccess(session.userId, adminAccessSteps(adminMessages));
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
