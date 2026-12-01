import { describe, expect, it } from "vitest";
import { countTeamTabs, teamChangeRefusal, teamTabOf, type TeamPerson } from "./team-access";

function person(overrides: Partial<TeamPerson> = {}): TeamPerson {
  return { id: "ana", email: "ana@time.local", banned: false, pendingInvite: false, ...overrides };
}

describe("teamTabOf", () => {
  it("puts someone who never came in under the pending invites", () => {
    expect(teamTabOf(person({ pendingInvite: true }))).toBe("invited");
  });

  it("keeps a blocked person out even if they never came in", () => {
    expect(teamTabOf(person({ banned: true, pendingInvite: true }))).toBe("blocked");
  });

  it("counts each tab", () => {
    const people = [person(), person({ pendingInvite: true }), person({ banned: true })];

    expect(countTeamTabs(people)).toEqual({ active: 1, invited: 1, blocked: 1 });
  });
});

describe("teamChangeRefusal", () => {
  const owners = ["dono@sellbridge.local"];

  it("lets an owner change someone else", () => {
    expect(
      teamChangeRefusal({
        actorId: "dono",
        person: person(),
        change: { kind: "role", role: "supervisor" },
        ownerEmails: owners,
      }),
    ).toBeNull();
  });

  it("refuses changing your own access", () => {
    expect(
      teamChangeRefusal({
        actorId: "ana",
        person: person(),
        change: { kind: "access", active: false },
        ownerEmails: owners,
      }),
    ).toContain("próprio acesso");
  });

  it("refuses changing an owner's address", () => {
    expect(
      teamChangeRefusal({
        actorId: "dono",
        person: person({ id: "outro", email: "DONO@sellbridge.local" }),
        change: { kind: "role", role: "agent" },
        ownerEmails: owners,
      }),
    ).toContain("dono da plataforma");
  });

  it("only cancels the invite of someone who never came in", () => {
    const change = { kind: "cancel_invite" } as const;

    expect(
      teamChangeRefusal({ actorId: "dono", person: person(), change, ownerEmails: owners }),
    ).toContain("não tem um convite pendente");
    expect(
      teamChangeRefusal({
        actorId: "dono",
        person: person({ pendingInvite: true }),
        change,
        ownerEmails: owners,
      }),
    ).toBeNull();
  });
});
