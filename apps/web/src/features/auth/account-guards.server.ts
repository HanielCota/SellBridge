import type { AccountIdentity } from "@sellbridge/shared/platform-owner";
import { nameSchema } from "@sellbridge/shared/schemas";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { z } from "zod";
import { ACCOUNT_ACTION_PATHS, assertMayActOnAccount } from "@/lib/server/account-protection.ts";
import { ACCOUNT_SECURITY_PATHS, isClosedToBrowsers } from "@/lib/server/auth-route-policy.ts";
import { recordImpersonatedCall, recordImpersonationEnded } from "@/lib/server/impersonation.ts";
import { guardImpersonation, roleOf } from "@/lib/server/impersonation-hook.ts";
import {
  isImpersonationOver,
  mayKeepVisiting,
  VISIT_OVER_MESSAGE,
} from "@/lib/server/impersonation-window.ts";
import { environment } from "@/lib/server/environment.ts";
import {
  createAuthRateLimitStorage,
  createMemoryRateLimitStore,
} from "@/lib/server/auth-rate-limit.ts";
import { sharedRateLimitStore } from "@/lib/server/queues.ts";
import { createSignInAccountLimit } from "@/lib/server/sign-in-account-limit.ts";
import { findVisitingStaff } from "@/lib/server/visiting-staff.ts";
import { E_MAIL_SIGN_UP_PATH } from "@/features/auth/sign-up-profile.ts";
import { hasErrorCode } from "@sellbridge/shared/errors";
import { isOwnAvatarImage } from "@/features/profile/avatar-key.ts";
import { parseSignUpBody } from "@/lib/server/sign-up-body.ts";
import { assertDeletionRequest } from "@/features/profile/account-deletion.server";
import { impersonatorOf } from "./session-activity.server";
import { confirmationLandingUrl } from "./confirmation-landing";
import {
  CONFIRMATION_COOKIE,
  CONFIRMATION_COOKIE_ATTRIBUTES,
  confirmedEmailOf,
} from "./confirmation-on-sign-in.server";

const updateUserBodySchema = z.object({
  name: nameSchema.optional(),
  image: z.string().nullish(),
});

type HookContext = Parameters<typeof getSessionFromCtx>[0];

let signInAccountLimit: ReturnType<typeof createSignInAccountLimit> | null = null;

/** Created on first use, so importing this module opens no Redis connection. */
function limitSignInPerAccount(path: string, body: unknown): Promise<void> {
  signInAccountLimit ??= createSignInAccountLimit({
    storage: createAuthRateLimitStorage({
      shared: sharedRateLimitStore("auth-account"),
      fallback: createMemoryRateLimitStore(),
      keySecret: environment.BETTER_AUTH_SECRET,
    }),
    enabled: environment.NODE_ENV === "production",
  });
  return signInAccountLimit(path, body);
}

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

/**
 * The confirmation link stores its token for the sign-in without confirming the account,
 * and the sign-in confirms once the password is right (`confirmEmailOnSignIn`).
 * Tokens that are expired, forged or for an e-mail change go on to Better Auth as before.
 */
async function sendConfirmationLinkToSignIn(context: HookContext): Promise<void> {
  if (context.path !== "/verify-email") {
    return;
  }
  const token = context.query?.token;
  if (typeof token !== "string") {
    return;
  }
  if ((await confirmedEmailOf(token, context.context.secret)) === null) {
    return;
  }
  const cookie = context.context.createAuthCookie(
    CONFIRMATION_COOKIE,
    CONFIRMATION_COOKIE_ATTRIBUTES,
  );
  context.setCookie(cookie.name, token, cookie.attributes);
  context.setHeader("cache-control", "no-store");
  context.setHeader("referrer-policy", "no-referrer");
  const callbackURL = context.query?.callbackURL;
  throw context.redirect(
    confirmationLandingUrl(typeof callbackURL === "string" ? callbackURL : undefined),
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
export const guardAccountRoutes = createAuthMiddleware(async (context) => {
  if (isClosedToBrowsers(context)) {
    throw new APIError("NOT_FOUND", { message: "Rota indisponível" });
  }
  await limitSignInPerAccount(context.path, context.body);
  await sendConfirmationLinkToSignIn(context);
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
export const recordVisitEvents = createAuthMiddleware(async (context) => {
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
