import { randomUUID } from "node:crypto";
import {
  createDeveloperApiKey,
  findOnboardingProfile,
  findPartnerAccount,
} from "@sellbridge/database/repositories";
import { member, tenantProfile } from "@sellbridge/database/schema";
import { createTestTenants, createTestUsers } from "@sellbridge/database/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/database", () => import("@/testing/real-database"));

import { database } from "@/lib/server/database";
import type { PartnerAccountDecision } from "./link-partner-account.server";
import { saveDecision } from "./partner-account-save.server";

let users: Awaited<ReturnType<typeof createTestUsers>>;
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let keyId = "";

function at(ids: readonly string[], index: number): string {
  const id = ids[index];
  if (id === undefined) {
    throw new Error(`No test id at ${index}`);
  }
  return id;
}

/** Eleven random digits: the column takes any CPF, and runs never collide. */
function randomCpf(): string {
  return Array.from({ length: 11 }, () => Math.floor(Math.random() * 10)).join("");
}

function createdDecision(index: number, cpf: string): PartnerAccountDecision {
  const organizationId = at(tenants.ids, index);
  const subject = `lp_${randomUUID()}`;
  return {
    subject,
    developerApiKeyId: keyId,
    account: { outcome: "created", organizationId, supportTicketId: null, ownerConfirmed: true },
    supportReason: null,
    link: { userId: at(users.ids, index), organizationId },
    event: { type: "account.created", subject, organizationId, data: { organizationId } },
    notifyOwner: null,
    holder: { fullName: "Maria Silva", cpf },
  };
}

const NEW_STUDENT = 0;
const CPF_TAKEN = 1;
const OTHER_ACCOUNT = 2;

beforeAll(async () => {
  users = await createTestUsers(database, 3);
  tenants = await createTestTenants(database, 3);
  for (const index of [NEW_STUDENT, CPF_TAKEN, OTHER_ACCOUNT]) {
    await database.insert(member).values({
      id: randomUUID(),
      organizationId: at(tenants.ids, index),
      userId: at(users.ids, index),
      role: "owner",
      createdAt: new Date(),
    });
  }
  const key = await createDeveloperApiKey(database, {
    name: "Loja Pronta",
    prefix: `sb_dev_${randomUUID().slice(0, 8)}`,
    secretHash: randomUUID(),
    scopes: ["accounts:link"],
    createdByUserId: at(users.ids, NEW_STUDENT),
    expiresAt: new Date("2027-11-25T00:00:00Z"),
  });
  keyId = key.id;
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
});

describe("saveDecision", () => {
  it("saves the purchase name and CPF as the holder, so the first step is done", async () => {
    const cpf = randomCpf();
    const decision = createdDecision(NEW_STUDENT, cpf);

    await saveDecision(decision);

    const profile = await findOnboardingProfile(database, at(tenants.ids, NEW_STUDENT));
    expect(profile.holder).toMatchObject({ fullName: "Maria Silva", cpf });
  });

  it("keeps the account and leaves the step open when another account holds the CPF", async () => {
    const cpf = randomCpf();
    await database.insert(tenantProfile).values({ tenantId: at(tenants.ids, OTHER_ACCOUNT), cpf });
    const decision = createdDecision(CPF_TAKEN, cpf);

    await saveDecision(decision);

    const profile = await findOnboardingProfile(database, at(tenants.ids, CPF_TAKEN));
    const account = await findPartnerAccount(database, decision.subject);
    expect(profile.holder).toBeNull();
    expect(account?.outcome).toBe("created");
  });
});
