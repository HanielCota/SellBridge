import { and, eq, exists, ne } from "drizzle-orm";
import type { Database, DatabaseExecutor } from "../client.ts";
import { account, member, organization, session, user } from "../schema/index.ts";

/** Who owns a stored password, with what the provisional student password rule looks at. */
export interface PasswordOwner {
  readonly role: string | null;
  readonly banned: boolean;
  readonly emailVerified: boolean;
  readonly mustChangePassword: boolean;
  readonly usesDefaultStudentPassword: boolean;
  readonly hasSupplierProfile: boolean;
  readonly createdAt: Date;
}

/** The owner of the e-mail and password sign-in whose stored hash is this one, if any. */
export async function findPasswordOwner(
  database: DatabaseExecutor,
  passwordHash: string,
): Promise<PasswordOwner | null> {
  const [owner] = await database
    .select({
      role: user.role,
      banned: user.banned,
      emailVerified: user.emailVerified,
      mustChangePassword: user.mustChangePassword,
      usesDefaultStudentPassword: user.usesDefaultStudentPassword,
      createdAt: user.createdAt,
      hasSupplierProfile: exists(
        database
          .select({ id: member.id })
          .from(member)
          .innerJoin(organization, eq(organization.id, member.organizationId))
          .where(and(eq(member.userId, user.id), eq(organization.kind, "supplier"))),
      ).mapWith(Boolean),
    })
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .where(and(eq(account.providerId, "credential"), eq(account.password, passwordHash)))
    .limit(1);
  if (owner === undefined) {
    return null;
  }
  return { ...owner, banned: owner.banned === true };
}

/**
 * Replaces the provisional password with the one she chose, clears both flags and ends every
 * other session (any of them may have used the provisional password), only while the account
 * still must change it. False when it no longer must (already changed).
 */
export async function setFirstPassword(
  database: Database,
  change: { userId: string; passwordHash: string; keepSessionId: string },
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    const cleared = await transaction
      .update(user)
      .set({ mustChangePassword: false, usesDefaultStudentPassword: false })
      .where(and(eq(user.id, change.userId), eq(user.mustChangePassword, true)))
      .returning({ id: user.id });
    if (cleared.length === 0) {
      return false;
    }
    const updated = await transaction
      .update(account)
      .set({ password: change.passwordHash, updatedAt: new Date() })
      .where(and(eq(account.userId, change.userId), eq(account.providerId, "credential")))
      .returning({ id: account.id });
    // The flags are only ever set together with a provisional password.
    if (updated.length === 0) {
      throw new Error("An account that must change its password has no password sign-in");
    }
    await transaction
      .delete(session)
      .where(and(eq(session.userId, change.userId), ne(session.id, change.keepSessionId)));
    return true;
  });
}
