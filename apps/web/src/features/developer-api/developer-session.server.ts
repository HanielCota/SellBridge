import { notFoundError } from "@sellbridge/shared/errors";
import { findLiveSession } from "@/lib/server/tenant-session";
import { environment } from "@/lib/server/environment";
import { isDeveloperSession, isPartnerOwnerEmail } from "./developer-access";

function impersonatorOf(session: object): string | null {
  if (!("impersonatedBy" in session)) {
    return null;
  }
  const { impersonatedBy } = session;
  return typeof impersonatedBy === "string" && impersonatedBy.length > 0 ? impersonatedBy : null;
}

/** The signed-in developer, and whether her keys may use the Loja Pronta partner scopes. */
export interface DeveloperAccess {
  userId: string;
  isPartnerOwner: boolean;
}

/** The signed-in developer's user id, or null for anyone else (signed out included). */
export async function findDeveloperUserId(headers: Headers): Promise<string | null> {
  const access = await findDeveloperAccess(headers);
  return access?.userId ?? null;
}

/** The signed-in developer's access, or null for anyone else (signed out included). */
export async function findDeveloperAccess(headers: Headers): Promise<DeveloperAccess | null> {
  const session = await findLiveSession(headers);
  if (session === null) {
    return null;
  }
  const { id, email, emailVerified, banned } = session.user;
  const allowed = isDeveloperSession(
    {
      account: { email, emailVerified, banned: banned === true },
      impersonatedBy: impersonatorOf(session.session),
    },
    environment.DEVELOPER_EMAILS,
  );
  if (!allowed) {
    return null;
  }
  return {
    userId: id,
    isPartnerOwner: isPartnerOwnerEmail(email, environment.LOJA_PRONTA_PARTNER_EMAIL),
  };
}

/**
 * Requires a developer; anyone else gets "not found", so the feature's existence is not
 * revealed to admins or customers.
 */
export async function requireDeveloperSession(headers: Headers): Promise<DeveloperAccess> {
  const access = await findDeveloperAccess(headers);
  if (access === null) {
    throw notFoundError("Página não encontrada");
  }
  return access;
}
