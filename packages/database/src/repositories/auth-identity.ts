import { asc, eq } from "drizzle-orm";
import type { Database, DatabaseExecutor } from "../client.ts";
import { user, member, organization } from "../schema/index.ts";

/** Authentication is account-wide and happens before an organization is selected. */
export async function findAuthIdentity(database: DatabaseExecutor, userId: string) {
  const [identity] = await database
    .select({
      email: user.email,
      emailVerified: user.emailVerified,
      emailConfirmationRequired: user.emailConfirmationRequired,
    })
    .from(user)
    .where(eq(user.id, userId));
  return identity ?? null;
}

/**
 * Every organization the user belongs to, oldest membership first. A member removed keeps an old
 * session, not the profile: it simply is no longer in this list.
 */
export async function membershipsOf(database: Database, userId: string) {
  return database
    .select({
      organizationId: member.organizationId,
      slug: organization.slug,
      kind: organization.kind,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt));
}

/** Returns the oldest organization the user belongs to, or null when there is none. */
export async function firstOrganizationId(
  database: Database,
  userId: string,
): Promise<string | null> {
  const membership = await database.query.member.findFirst({
    where: eq(member.userId, userId),
    orderBy: asc(member.createdAt),
  });
  if (!membership) {
    return null;
  }
  return membership.organizationId;
}

export function staffAccessOf(database: Database, userId: string) {
  return database.query.user.findFirst({
    where: eq(user.id, userId),
    columns: { role: true, banned: true },
  });
}

export function accountContact(database: Database, userId: string) {
  return database.query.user.findFirst({
    where: eq(user.id, userId),
    columns: { email: true, name: true },
  });
}
