import { type DeveloperScope, PARTNER_SCOPES } from "@sellbridge/shared/developer-api";

/** The account fields that decide developer access. */
export interface DeveloperCandidate {
  email: string;
  emailVerified: boolean;
  banned: boolean;
}

/**
 * Whether the account may use the developer API: its confirmed e-mail is in `DEVELOPER_EMAILS`
 * and it is not blocked. The app role plays no part, so admins are not developers by default.
 */
export function isDeveloperAccount(
  account: DeveloperCandidate,
  developerEmails: readonly string[],
): boolean {
  if (!account.emailVerified || account.banned) {
    return false;
  }
  return developerEmails.includes(account.email.trim().toLowerCase());
}

/**
 * The signed-in session, and also not a staff member using "Entrar como cliente": the
 * impersonating admin would otherwise borrow the developer's access.
 */
export function isDeveloperSession(
  session: { account: DeveloperCandidate; impersonatedBy: string | null },
  developerEmails: readonly string[],
): boolean {
  if (session.impersonatedBy !== null) {
    return false;
  }
  return isDeveloperAccount(session.account, developerEmails);
}

/** Whether the account is the configured Loja Pronta partner, the only one whose keys use partner scopes. */
export function isPartnerOwnerEmail(email: string, partnerEmail: string | undefined): boolean {
  if (partnerEmail === undefined) {
    return false;
  }
  return email.trim().toLowerCase() === partnerEmail;
}

/** The scopes a key really grants: the partner scopes only for the partner's own keys. */
export function grantedDeveloperScopes(
  scopes: readonly DeveloperScope[],
  isPartnerOwner: boolean,
): DeveloperScope[] {
  if (isPartnerOwner) {
    return [...scopes];
  }
  return scopes.filter((scope) => !PARTNER_SCOPES.includes(scope));
}
