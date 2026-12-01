import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminAuditEvents, session, user, userActivity, verification } from "../schema/index.ts";
import { createTestDatabase } from "../testing/fixtures.ts";
import {
  cancelPendingTeamInvite,
  findAccountByEmail,
  isPendingTeamInvite,
  listStaffMembers,
} from "./staff-team.ts";

const database = createTestDatabase();
const agent = `team-agent-${randomUUID()}`;
const invited = `team-invited-${randomUUID()}`;
const reseller = `team-reseller-${randomUUID()}`;
const lastSeen = new Date("2026-01-02T10:00:00.000Z");

beforeAll(async () => {
  await database.insert(user).values([
    {
      id: agent,
      name: "Atendente",
      email: `${agent}@sellbridge.test`,
      role: "agent",
      image: "https://fotos.sellbridge.test/atendente.jpg",
    },
    { id: reseller, name: "Revendedora", email: `${reseller}@sellbridge.test` },
    { id: invited, name: "Convidada", email: `${invited}@sellbridge.test`, role: "supervisor" },
  ]);
  await database.insert(userActivity).values({ userId: agent, lastSeenAt: lastSeen });
});

afterAll(async () => {
  await database.delete(user).where(inArray(user.id, [agent, reseller, invited]));
  await database.$client.end();
});

describe("listStaffMembers", () => {
  it("lists the team with role and last access, and leaves resellers out", async () => {
    const team = await listStaffMembers(database);
    expect(team.find((member) => member.id === agent)).toMatchObject({
      name: "Atendente",
      role: "agent",
      lastSeenAt: lastSeen,
      banned: false,
      // Regression: the team list drew initials because the photo never left the database.
      image: "https://fotos.sellbridge.test/atendente.jpg",
    });
    expect(team.some((member) => member.id === reseller)).toBe(false);
  });
});

describe("findAccountByEmail", () => {
  it("finds the account whatever the case of the address", async () => {
    const found = await findAccountByEmail(database, `${reseller}@SellBridge.test`.toUpperCase());
    expect(found).toMatchObject({ id: reseller, emailVerified: false });
    expect(await findAccountByEmail(database, "ninguem@sellbridge.test")).toBeNull();
  });
});

describe("isPendingTeamInvite", () => {
  it("is true only for someone on the team who never came in", async () => {
    expect(await isPendingTeamInvite(database, invited)).toBe(true);
    expect(await isPendingTeamInvite(database, agent)).toBe(false);
    expect(await isPendingTeamInvite(database, reseller)).toBe(false);
  });
});

it("only deletes a confirmed team invitation without a session or activity", async () => {
  const ids: string[] = [randomUUID(), randomUUID(), randomUUID()];
  const [pending, signedIn, existing] = ids.map((id) => ({
    id,
    name: "Candidate",
    email: `${id}@sellbridge.test`,
    role: "agent",
  }));

  if (!pending || !signedIn || !existing) {
    throw new Error("Missing account fixtures");
  }

  await database.insert(user).values([pending, signedIn, existing]);
  await database.insert(adminAuditEvents).values([
    { adminId: agent, userId: pending.id, action: "team_invited" },
    { adminId: agent, userId: signedIn.id, action: "team_invited" },
    { adminId: agent, userId: existing.id, action: "team_invited", details: { resent: true } },
  ]);
  await database.insert(session).values({
    id: randomUUID(),
    token: randomUUID(),
    userId: signedIn.id,
    expiresAt: new Date("2026-12-31T00:00:00Z"),
    updatedAt: lastSeen,
  });
  await database.insert(verification).values({
    id: randomUUID(),
    identifier: `reset-password:${randomUUID()}`,
    value: pending.id,
    expiresAt: new Date("2026-12-31T00:00:00Z"),
  });

  try {
    const team = (await listStaffMembers(database)).filter(({ id }) => ids.includes(id));
    expect(team.filter(({ pendingInvite }) => pendingInvite).map(({ id }) => id)).toEqual([
      pending.id,
    ]);

    for (const account of [signedIn, existing]) {
      await expect(
        cancelPendingTeamInvite(database, {
          adminId: agent,
          userId: account.id,
          email: account.email,
        }),
      ).resolves.toBe(false);
    }

    const request = { adminId: agent, userId: pending.id, email: pending.email };
    await expect(cancelPendingTeamInvite(database, request)).resolves.toBe(true);
    await expect(cancelPendingTeamInvite(database, request)).resolves.toBe(false);
    expect(await findAccountByEmail(database, pending.email)).toBeNull();
    expect(
      await database.select().from(verification).where(eq(verification.value, pending.id)),
    ).toEqual([]);
    const cancellations = await database
      .select({ userId: adminAuditEvents.userId })
      .from(adminAuditEvents)
      .where(
        and(
          eq(adminAuditEvents.adminId, agent),
          eq(adminAuditEvents.action, "team_invite_cancelled"),
        ),
      );
    expect(cancellations).toEqual([{ userId: null }]);
  } finally {
    await database.delete(adminAuditEvents).where(eq(adminAuditEvents.adminId, agent));
    await database.delete(verification).where(eq(verification.value, pending.id));
    await database.delete(user).where(inArray(user.id, ids));
  }
});
