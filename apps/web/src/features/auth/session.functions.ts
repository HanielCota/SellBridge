import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { isAppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { getCookie, getRequest, getRequestHeaders, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { hasAcceptedTerms } from "@sellbridge/database/repositories";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { isTeamModeOn, isTeamOnlyAccount } from "@/features/auth/team-mode";
import { isDeveloperSession } from "@/features/developer-api/developer-access";
import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { auth, isGoogleSignInEnabled } from "@/lib/server/auth";
import { buyerQuestionsEnabled } from "@/lib/server/buyer-questions-switch";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { listMemberships } from "@/lib/server/membership";
import { DEFAULT_RETURN_PATH } from "@/features/admin/impersonation-return";
import { staffMiddleware } from "@/lib/server/middleware";
import { readSession, resolveProfileId } from "@/lib/server/tenant-session";
import { requestedProfileOf } from "@/lib/profile-param";
import { ADMIN_MODE_COOKIE } from "@/features/auth/admin-mode-cookie";
import {
  CONTRACT_NOT_REQUIRED,
  type SessionContract,
  toSessionContract,
} from "@/features/contract-signing/contract-gate";
import {
  contractStandingUnderSwitch,
  loadContractSigningSince,
} from "@/features/contract-signing/contract-signing.server";

/**
 * Admin mode is a display preference: it shows the team tools (support inbox, customers) in the
 * interface to anyone on the SellBridge team. Permissions still come from the account role,
 * checked on every request.
 */
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  /** False until the e-mail is confirmed: the profile page offers a new link. */
  emailVerified: boolean;
  role: string;
  /** Profile photo URL (uploaded or from Google); null shows the initials. */
  image: string | null;
  /** ISO date the account was created ("Membro desde" on the profile page). */
  createdAt: string;
}

/** One of the account's profiles, as the header lists it (no ids: the slug opens it). */
export interface AccountProfile {
  slug: string;
  kind: ProfileKind;
}

export interface AppSession {
  user: SessionUser;
  tenantId: string | null;
  /** The slug of the profile this page works on (`?perfil=`), or null for an account with none. */
  profileSlug: string | null;
  /** The slug the page asked for when it is not one of the account's profiles. */
  foreignProfile: string | null;
  /**
   * Seller or supplier: which screens and menu the app shows (`profileRedirectFor`), for this
   * page's profile.
   */
  profileKind: ProfileKind;
  /** Every profile of the account, oldest first: admin mode opens the other kind's tabs. */
  profiles: AccountProfile[];
  /** Set while an admin is using the app as this user ("entrar como cliente"). */
  impersonatedBy: string | null;
  /** When an admin's visit ends on its own (ISO), or null outside one. */
  impersonationEndsAt: string | null;
  /** True only for team members (agent, supervisor, admin) with the mode on (`isTeamModeOn`). */
  adminMode: boolean;
  /** A team member with no profile (`isTeamOnlyAccount`): team pages only, mode always on. */
  teamOnly: boolean;
  /** Whether this person accepted the terms in force (item 26.a): the app asks first. */
  termsAccepted: boolean;
  /** Still on Loja Pronta's provisional password: the app asks for her own before anything. */
  mustChangePassword: boolean;
  /** The tab profile's contract: whether it must sign, and until when (contracts, section 1). */
  contract: SessionContract;
  /** The "Perguntas" page is on (BUYER_QUESTIONS_ENABLED): the menu shows it. */
  buyerQuestionsEnabled: boolean;
  /** Listed in DEVELOPER_EMAILS: the team bar shows the hidden developer keys page. */
  isDeveloper: boolean;
}

export const getAppSession = createServerFn({ method: "GET" }).handler(
  async (): Promise<AppSession | null> => {
    const reading = await readSession(getRequestHeaders());
    if (reading.status === "signed_out") {
      return null;
    }
    if (reading.status === "visit_ended") {
      return leaveEndedVisit();
    }
    const { session } = reading;
    const role = session.user.role ?? "user";
    // Runs before every navigation and hover preload, so the two lookups go out together.
    const [profile, termsAccepted, contractSigningSince] = await Promise.all([
      resolvePageProfile(session.user.id, session.session.activeOrganizationId),
      hasAcceptedTerms(database, session.user.id, TERMS_VERSION),
      loadContractSigningSince(),
    ]);
    const teamOnly = isTeamOnlyAccount(role, profile.profiles.length);
    const contract = await sessionContract(profile, contractSigningSince);
    return {
      user: {
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        emailVerified: session.user.emailVerified,
        role,
        image: session.user.image ?? null,
        createdAt: new Date(session.user.createdAt).toISOString(),
      },
      adminMode: teamOnly || isTeamModeOn(role, getCookie(ADMIN_MODE_COOKIE)),
      teamOnly,
      ...profile,
      impersonatedBy: session.session.impersonatedBy ?? null,
      impersonationEndsAt: session.session.impersonatedBy
        ? new Date(session.session.expiresAt).toISOString()
        : null,
      termsAccepted,
      mustChangePassword: session.user.mustChangePassword === true,
      contract,
      buyerQuestionsEnabled: buyerQuestionsEnabled(),
      isDeveloper: isDeveloperSession(
        {
          account: {
            email: session.user.email,
            emailVerified: session.user.emailVerified,
            banned: session.user.banned === true,
          },
          impersonatedBy: session.session.impersonatedBy ?? null,
        },
        environment.DEVELOPER_EMAILS,
      ),
    };
  },
);

/**
 * An ended visit used to open the customer's pages with every call inside them refused. The tab
 * goes back to the team account; when that is gone too, it is signed out and the login opens.
 */
async function leaveEndedVisit(): Promise<null> {
  const headers = getRequestHeaders();
  try {
    await auth.api.stopImpersonating({ headers });
  } catch (error) {
    logger.warn("session.visit_stop_failed", { error });
    await signOutEndedVisit(headers);
    return null;
  }
  throw redirect({ href: DEFAULT_RETURN_PATH });
}

async function signOutEndedVisit(headers: Headers): Promise<void> {
  try {
    await auth.api.signOut({ headers });
  } catch (error) {
    // The visit stays refused by every server call; the login form replaces it on sign-in.
    logger.warn("session.visit_sign_out_failed", { error });
  }
}

/**
 * Only a profile signs; an account with none (the team) has nothing to sign, and with the switch
 * off nobody does, without another query.
 */
async function sessionContract(
  profile: PageProfile,
  requiredSince: Date | null,
): Promise<SessionContract> {
  if (profile.tenantId === null || requiredSince === null) {
    return CONTRACT_NOT_REQUIRED;
  }
  const standing = await contractStandingUnderSwitch({
    tenantId: profile.tenantId,
    kind: profile.profileKind,
    requiredSince,
  });
  return toSessionContract(standing, profile.profileKind);
}

interface PageProfile {
  tenantId: string | null;
  profileSlug: string | null;
  foreignProfile: string | null;
  profileKind: ProfileKind;
  profiles: AccountProfile[];
}

/** The profile of the page being opened, by the same rules every server call follows. */
async function resolvePageProfile(
  userId: string,
  sessionActive: string | null | undefined,
): Promise<PageProfile> {
  const requested = requestedProfileOf({ headers: getRequestHeaders(), url: getRequest().url });
  const memberships = await listMemberships(userId);
  const profiles = memberships.map(({ slug, kind }) => ({ slug, kind }));
  try {
    const { organizationId, kind } = resolveProfileId({ requested, sessionActive, memberships });
    const slug = memberships.find((item) => item.organizationId === organizationId)?.slug ?? null;
    return {
      tenantId: organizationId,
      profileSlug: slug,
      foreignProfile: null,
      profileKind: kind,
      profiles,
    };
  } catch (error) {
    if (!isAppError(error) || error.code !== "FORBIDDEN") {
      throw error;
    }
    const foreignProfile = requested !== null && memberships.length > 0 ? requested : null;
    // No profile of the account is open: the seller screens show the refusal or the sign-up step.
    return { tenantId: null, profileSlug: null, foreignProfile, profileKind: "seller", profiles };
  }
}

export interface SignInOptions {
  google: boolean;
}

/** Which sign-in methods are configured on the server (drives the login/sign-up buttons). */
export const getSignInOptions = createServerFn({ method: "GET" }).handler(
  async (): Promise<SignInOptions> => ({ google: isGoogleSignInEnabled }),
);

export const setAdminMode = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("support.answer")])
  .validator(z.object({ enabled: z.boolean() }))
  .handler(async ({ data }) => {
    setCookie(ADMIN_MODE_COOKIE, data.enabled ? "on" : "off", {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: environment.NODE_ENV === "production",
      maxAge: ONE_YEAR_SECONDS,
    });
    return { adminMode: data.enabled };
  });
