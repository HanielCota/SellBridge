import type { StaffRole } from "@sellbridge/shared/staff-access";

/*
 * The team access page: which tab each person sits in, and what an owner may change on someone.
 * The server checks the same rules before calling Better Auth.
 */

export type TeamTab = "active" | "invited" | "blocked";

export interface TeamPerson {
  id: string;
  email: string;
  banned: boolean;
  pendingInvite: boolean;
}

/** Blocked first: a blocked person who never came in is still out, not invited. */
export function teamTabOf(person: Pick<TeamPerson, "banned" | "pendingInvite">): TeamTab {
  if (person.banned) {
    return "blocked";
  }

  return person.pendingInvite ? "invited" : "active";
}

export function countTeamTabs(people: readonly TeamPerson[]): Record<TeamTab, number> {
  const counts: Record<TeamTab, number> = { active: 0, invited: 0, blocked: 0 };
  for (const person of people) {
    counts[teamTabOf(person)] += 1;
  }
  return counts;
}

export type TeamChange =
  | { kind: "role"; role: StaffRole }
  | { kind: "access"; active: boolean }
  | { kind: "cancel_invite" };

/**
 * Null when the change may go ahead, else the sentence the screen shows. Nobody changes their
 * own access, and an owner's address is always an admin, set by the configuration.
 */
export function teamChangeRefusal(input: {
  actorId: string;
  person: TeamPerson;
  change: TeamChange;
  ownerEmails: readonly string[];
}): string | null {
  const { actorId, person, change, ownerEmails } = input;
  if (actorId === person.id) {
    return "Você não pode mudar o seu próprio acesso. Peça para outro dono da plataforma.";
  }
  if (ownerEmails.includes(person.email.toLowerCase())) {
    return "Este e-mail é de um dono da plataforma: o acesso dele vem da configuração.";
  }
  if (change.kind === "cancel_invite" && teamTabOf(person) !== "invited") {
    return "Esta conta não tem um convite pendente. Para tirar o acesso, use Tirar o acesso.";
  }

  return null;
}
