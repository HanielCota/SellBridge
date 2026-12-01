import { isStaffRole, STAFF_ROLES } from "@sellbridge/shared/staff-access";
import { and, asc, eq, inArray, like, ne, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { adminAuditEvents, session, user, userActivity, verification } from "../schema/index.ts";

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Profile photo; null draws the initials. */
  image: string | null;
  emailVerified: boolean;
  banned: boolean;
  createdAt: Date;
  /** When they last used the app themself; null for someone invited who never came in. */
  lastSeenAt: Date | null;
  pendingInvite: boolean;
}

/** Activity is best-effort. Deletion also needs provenance and no existing session. */
function pendingInvitation() {
  return sql<boolean>`
    exists (
      select 1 from ${adminAuditEvents}
      where ${adminAuditEvents.userId} = ${user.id}
        and ${adminAuditEvents.action} = 'team_invited'
        and (${adminAuditEvents.details}->>'resent') is distinct from 'true'
    )
    and not exists (select 1 from ${userActivity} where ${userActivity.userId} = ${user.id})
    and not exists (select 1 from ${session} where ${session.userId} = ${user.id})
  `;
}

/** The SellBridge team (item 28.a), by name. */
export async function listStaffMembers(database: Database): Promise<StaffMember[]> {
  const rows = await database
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      image: user.image,
      emailVerified: user.emailVerified,
      banned: sql<boolean>`coalesce(${user.banned}, false)`,
      createdAt: user.createdAt,
      lastSeenAt: userActivity.lastSeenAt,
      pendingInvite: pendingInvitation(),
    })
    .from(user)
    .leftJoin(userActivity, eq(userActivity.userId, user.id))
    .where(inArray(user.role, [...STAFF_ROLES]))
    .orderBy(asc(user.name));
  return rows.map((row) => ({ ...row, role: row.role ?? "agent" }));
}

/** Lock the account before checking for sessions and delete it in the same transaction as the audit. */
export async function cancelPendingTeamInvite(
  database: Database,
  input: { adminId: string; userId: string; email: string },
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    const [candidate] = await transaction
      .select({ role: user.role })
      .from(user)
      .where(
        and(
          eq(user.id, input.userId),
          ne(user.id, input.adminId),
          eq(user.email, input.email),
          inArray(user.role, [...STAFF_ROLES]),
          sql`not coalesce(${user.banned}, false)`,
        ),
      )
      .for("update");

    if (candidate === undefined) {
      return false;
    }

    const [removed] = await transaction
      .delete(user)
      .where(and(eq(user.id, input.userId), pendingInvitation()))
      .returning({ id: user.id });

    if (removed === undefined) {
      return false;
    }

    await transaction
      .delete(verification)
      .where(
        and(
          eq(verification.value, input.userId),
          like(verification.identifier, "reset-password:%"),
        ),
      );
    await transaction.insert(adminAuditEvents).values({
      adminId: input.adminId,
      action: "team_invite_cancelled",
      details: { role: candidate.role },
    });
    return true;
  });
}

/** The account registered with this address, compared without case. */
export async function findAccountByEmail(
  database: Database,
  email: string,
): Promise<{ id: string; email: string; role: string | null; emailVerified: boolean } | null> {
  const [row] = await database
    .select({ id: user.id, email: user.email, role: user.role, emailVerified: user.emailVerified })
    .from(user)
    .where(sql`lower(${user.email}) = ${email.toLowerCase()}`)
    .limit(1);
  return row ?? null;
}

/**
 * Someone on the team who never used the app: a set-password e-mail to them is the team
 * invite (auth.ts words it so). Decided by the account, not by anything in the request.
 */
export async function isPendingTeamInvite(database: Database, userId: string): Promise<boolean> {
  const [row] = await database
    .select({ role: user.role, lastSeenAt: userActivity.lastSeenAt })
    .from(user)
    .leftJoin(userActivity, eq(userActivity.userId, user.id))
    .where(eq(user.id, userId));
  if (row === undefined) {
    return false;
  }
  return isStaffRole(row.role) && row.lastSeenAt === null;
}
