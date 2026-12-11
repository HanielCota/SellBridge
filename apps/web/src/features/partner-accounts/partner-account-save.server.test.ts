import { randomUUID } from "node:crypto";
import {
  createDeveloperApiKey,
  createTicket,
  findOnboardingProfile,
  findPartnerAccount,
} from "@sellbridge/database/repositories";
import { member, tenantProfile, tickets } from "@sellbridge/database/schema";
import { createTestTenants, createTestUsers } from "@sellbridge/database/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/database", () => import("@/testing/real-database"));
vi.mock("@/lib/server/environment", () => ({
  environment: { DATABASE_URL: process.env.DATABASE_URL, NODE_ENV: "test" },
}));

import { database } from "@/lib/server/database";
import {
  type LinkPartnerAccountSteps,
  linkPartnerAccount,
  type PartnerAccountDecision,
} from "./link-partner-account.server";
import { withPartnerAccountLock } from "./partner-account-lock.server";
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
const SUPPLIER = 3;

beforeAll(async () => {
  users = await createTestUsers(database, 4);
  tenants = await createTestTenants(database, 4);
  for (const index of [NEW_STUDENT, CPF_TAKEN, OTHER_ACCOUNT, SUPPLIER]) {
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
  it("opens one support ticket when requests for the same supplier e-mail arrive together", async () => {
    const supplierOrganizationId = at(tenants.ids, SUPPLIER);
    const steps: LinkPartnerAccountSteps = {
      findPartnerAccount: async (subject) => findPartnerAccount(database, subject),
      findEmailAccountUse: async () => ({
        userId: at(users.ids, SUPPLIER),
        isStaff: false,
        supplierOrganizationId,
        sellerOrganizationId: null,
        anyOrganizationId: supplierOrganizationId,
      }),
      findSellersByHolderCpf: async () => [],
      isAdminEmail: () => false,
      createStudentAccount: async () => {
        throw new Error("A supplier e-mail never creates an account");
      },
      saveDecision,
      discardStudentAccount: async () => undefined,
      notifyLinkedByCpf: async () => undefined,
      withDecisionLock: async (student, decide) => withPartnerAccountLock(student, decide),
      openSupportTicket: async (ticket) => {
        const { ticketId } = await createTicket(database, {
          tenantId: ticket.organizationId,
          userId: ticket.userId,
          category: "account",
          subject: "Compra da Loja Pronta precisa do suporte",
          body: "Teste",
          attachments: [],
        });
        return ticketId;
      },
    };
    const purchase = {
      subject: `lp_${randomUUID()}`,
      email: "fornecedor@example.com",
      name: "Maria Silva",
      cpf: null,
      developerApiKeyId: keyId,
    };

    const accounts = await Promise.all([
      linkPartnerAccount(purchase, steps),
      linkPartnerAccount(purchase, steps),
      linkPartnerAccount(purchase, steps),
    ]);

    const opened = await database
      .select({ id: tickets.id })
      .from(tickets)
      .where(eq(tickets.tenantId, supplierOrganizationId));
    expect(opened).toHaveLength(1);
    expect(accounts.map((account) => account.supportTicketId)).toEqual([
      opened[0]?.id,
      opened[0]?.id,
      opened[0]?.id,
    ]);
  });
});
