import {
  cancelPendingTeamInvite,
  findAccountByEmail,
  listStaffMembers,
  recordAdminEvent,
} from "@sellbridge/database/repositories";
import {
  conflictError,
  forbiddenError,
  isAppError,
  notFoundError,
} from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { isPlatformOwner, type AccountIdentity } from "@sellbridge/shared/platform-owner";
import { inviteTeamMemberSchema, type InviteTeamMemberInput } from "@sellbridge/shared/schemas";
import { STAFF_ROLES, type StaffRole } from "@sellbridge/shared/staff-access";
import { planTeamInvite } from "@sellbridge/shared/team-invite";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { APIError } from "better-auth/api";
import { z } from "zod";
import { auth } from "@/lib/server/auth";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { adminMiddleware } from "@/lib/server/middleware";
import { teamChangeRefusal, teamTabOf, type TeamChange } from "./team-access";

const memberIdSchema = z.object({ userId: z.string().min(1).max(64) });

const NOT_OWNER_MESSAGE = "Só um dono da plataforma convida e muda a equipe";

/** Bringing someone into the team is managing the team: owners only (`platform-owner.ts`). */
function requireOwner(actor: AccountIdentity): void {
  if (!isPlatformOwner(actor, environment.ADMIN_EMAILS)) {
    throw forbiddenError(NOT_OWNER_MESSAGE);
  }
}

/**
 * Better Auth refuses with its own errors (two invites to one address at once, a guard); the
 * screen gets a clear sentence instead of the generic failure.
 */
function inviteError(error: unknown): unknown {
  if (isAppError(error) || !(error instanceof APIError)) {
    return error;
  }
  if (error.body?.code === "USER_ALREADY_EXISTS") {
    return conflictError("Já existe uma conta com este e-mail. Atualize a página e tente de novo");
  }
  return conflictError("Não foi possível concluir o convite. Tente de novo em instantes");
}

/** A password nobody knows: the person creates their own through the invite link. */
function unusablePassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Buffer.from(bytes).toString("base64url");
}

/** The set-password link; auth.ts words it as an invitation for a pending team member. */
async function sendInviteLink(email: string): Promise<void> {
  await auth.api.requestPasswordReset({ body: { email, redirectTo: "/redefinir-senha" } });
}

async function setTeamRole(userId: string, role: StaffRole): Promise<void> {
  await auth.api.setRole({ body: { userId, role }, headers: getRequestHeaders() });
}

/**
 * Creates the account, gives the role and sends the link. An attendant or supervisor is born with
 * no store (`sign-up-profile.ts`), and every account as a plain user (auth.ts databaseHooks), so
 * the role comes after; if that or the e-mail fails, the account is removed, so a retry starts
 * clean instead of finding a half-made account.
 */
async function createInvitedAccount(adminId: string, data: InviteTeamMemberInput): Promise<void> {
  const created = await auth.api.createUser({
    body: {
      email: data.email,
      name: data.name,
      password: unusablePassword(),
      // Read by sign-up-profile.ts: attendants and supervisors get no store.
      role: data.role,
      // Only an owner invites, and the link itself goes to the mailbox.
      data: { emailVerified: true },
    },
    headers: getRequestHeaders(),
  });
  const userId = created.user.id;
  try {
    await setTeamRole(userId, data.role);
    await sendInviteLink(data.email);
  } catch (error) {
    logger.error("admin.team_invite_rolled_back", { adminId, userId, error });
    await auth.api.removeUser({ body: { userId }, headers: getRequestHeaders() });
    throw error;
  }
  await recordAdminEvent(database, {
    adminId,
    userId,
    action: "team_invited",
    details: { role: data.role },
  });
  logger.info("admin.team_invited", { adminId, userId });
}

async function inviteTeamMember(adminId: string, data: InviteTeamMemberInput) {
  const existing = await findAccountByEmail(database, data.email);
  const plan = planTeamInvite(data.email, existing, data.role, environment.ADMIN_EMAILS);
  if (plan.kind === "refuse") {
    throw conflictError(plan.reason);
  }
  if (plan.kind === "create") {
    await createInvitedAccount(adminId, data);
    return { status: "invited" as const };
  }
  await setTeamRole(plan.userId, data.role);
  await recordAdminEvent(database, {
    adminId,
    userId: plan.userId,
    action: "role_changed",
    details: { role: data.role, from: plan.previousRole },
  });
  logger.info("admin.team_role_changed", { adminId, userId: plan.userId });
  return { status: "promoted" as const };
}

export const adminListTeam = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async ({ context }) => {
    const members = await listStaffMembers(database);
    return {
      members: members.map((member) => ({
        ...member,
        // Why role and access are fixed for this row (self, owner address); null when free.
        lockedReason: teamChangeRefusal({
          actorId: context.userId,
          person: member,
          change: { kind: "access", active: true },
          ownerEmails: environment.ADMIN_EMAILS,
        }),
      })),
      canInvite: isPlatformOwner(context.actor, environment.ADMIN_EMAILS),
      viewerId: context.userId,
    };
  });

/**
 * Invites a person into the team with a role (item 28.a): a new address gets an account and
 * a link to create the password; someone already on the team gets the new role.
 */
export const adminInviteTeamMember = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(inviteTeamMemberSchema)
  .handler(async ({ context, data }) => {
    requireOwner(context.actor);
    try {
      return await inviteTeamMember(context.userId, data);
    } catch (error) {
      throw inviteError(error);
    }
  });

/** A new link for someone invited who never came in (the first one lasts an hour). */
export const adminResendTeamInvite = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(memberIdSchema)
  .handler(async ({ context, data }) => {
    requireOwner(context.actor);
    const member = (await listStaffMembers(database)).find((row) => row.id === data.userId);
    if (member === undefined) {
      throw notFoundError(
        "Pessoa não encontrada na equipe. Atualize a página de Equipe e tente de novo.",
      );
    }
    if (teamTabOf(member) !== "invited") {
      throw conflictError("Esta conta não tem um convite pendente. Use Redefinir senha na ficha.");
    }
    await sendInviteLink(member.email);
    await recordAdminEvent(database, {
      adminId: context.userId,
      userId: member.id,
      action: "team_invited",
      details: { role: member.role, resent: true },
    });
    logger.info("admin.team_invite_resent", { adminId: context.userId, userId: member.id });
    return { ok: true };
  });

const teamRoleChangeSchema = memberIdSchema.extend({
  role: z.enum(STAFF_ROLES, { error: "Escolha o cargo" }),
});
const teamAccessChangeSchema = memberIdSchema.extend({ active: z.boolean() });

type StaffMemberRow = Awaited<ReturnType<typeof listStaffMembers>>[number];

/** The team member the change is about, after the same refusals the screen shows. */
async function requireChangeableMember(
  actorId: string,
  userId: string,
  change: TeamChange,
): Promise<StaffMemberRow> {
  const member = (await listStaffMembers(database)).find((row) => row.id === userId);
  if (member === undefined) {
    throw notFoundError("Pessoa não encontrada na equipe. Atualize a página e tente de novo.");
  }
  const refusal = teamChangeRefusal({
    actorId,
    person: member,
    change,
    ownerEmails: environment.ADMIN_EMAILS,
  });
  if (refusal !== null) {
    throw conflictError(refusal);
  }
  return member;
}

/** Changes the role of someone on the team (Atendente, Supervisor, Admin). */
export const adminChangeTeamRole = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(teamRoleChangeSchema)
  .handler(async ({ context, data }) => {
    requireOwner(context.actor);
    const change: TeamChange = { kind: "role", role: data.role };
    const member = await requireChangeableMember(context.userId, data.userId, change);
    if (member.role === data.role) {
      return { ok: true };
    }
    await setTeamRole(member.id, data.role);
    await recordAdminEvent(database, {
      adminId: context.userId,
      userId: member.id,
      action: "role_changed",
      details: { role: data.role, from: member.role },
    });
    logger.info("admin.team_role_changed", { adminId: context.userId, userId: member.id });
    return { ok: true };
  });

async function applyTeamBan(userId: string, active: boolean): Promise<void> {
  const headers = getRequestHeaders();
  if (active) {
    await auth.api.unbanUser({ body: { userId }, headers });
    return;
  }
  await auth.api.banUser({
    body: { userId, banReason: "Acesso da equipe retirado pelo dono" },
    headers,
  });
}

/**
 * Takes away or gives back a team member's access. Blocking ends their sessions (Better Auth),
 * and the support queue already treats a blocked assignee as nobody, so their tickets go back.
 */
export const adminSetTeamAccess = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(teamAccessChangeSchema)
  .handler(async ({ context, data }) => {
    requireOwner(context.actor);
    const change: TeamChange = { kind: "access", active: data.active };
    const member = await requireChangeableMember(context.userId, data.userId, change);
    await applyTeamBan(member.id, data.active);
    await recordAdminEvent(database, {
      adminId: context.userId,
      userId: member.id,
      action: "ban_changed",
      details: { banned: !data.active, team: true },
    });
    logger.info("admin.team_access_changed", {
      adminId: context.userId,
      userId: member.id,
      active: data.active,
    });
    return { ok: true };
  });

/**
 * Cancels the invite of someone who never came in: the account is removed, so the link stops
 * working. The database rechecks pending status and writes the audit in the same transaction.
 */
export const adminCancelTeamInvite = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(memberIdSchema)
  .handler(async ({ context, data }) => {
    requireOwner(context.actor);
    const change: TeamChange = { kind: "cancel_invite" };
    const member = await requireChangeableMember(context.userId, data.userId, change);
    const cancelled = await cancelPendingTeamInvite(database, {
      adminId: context.userId,
      userId: member.id,
      email: member.email,
    });

    if (!cancelled) {
      throw conflictError("O convite não está mais pendente. Atualize a página e tente de novo.");
    }

    logger.info("admin.team_invite_cancelled", { adminId: context.userId, userId: member.id });
    return { ok: true };
  });
