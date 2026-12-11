import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  lojaProntaLinks,
  member,
  organization,
  partnerAccounts,
  tenantProfile,
  user,
} from "../schema/index.ts";
import { createTestDatabase, createTestTenants, createTestUsers } from "../testing/fixtures.ts";
import { createDeveloperApiKey } from "./developer-api-keys.ts";
import {
  claimPartnerIdempotencyKey,
  confirmPartnerAccountOwner,
  findEmailAccountUse,
  findLatestAcceptedTermsVersion,
  findLojaProntaLogin,
  findPartnerAccount,
  findPartnerAccountKeyOwner,
  findPublishAuthorizedAt,
  findSellersByHolderCpf,
  linkLojaProntaPurchase,
  recordPartnerAccount,
  savePublishAuthorization,
} from "./loja-pronta.ts";
import { recordTermsAcceptance } from "./terms-acceptances.ts";

const database = createTestDatabase();
let users: Awaited<ReturnType<typeof createTestUsers>>;
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let keyId = "";
const subjects: string[] = [];

function at(ids: readonly string[], index: number): string {
  const id = ids[index];
  if (id === undefined) {
    throw new Error(`No test id at ${index}`);
  }
  return id;
}

function newSubject(): string {
  const subject = `lp_${randomUUID()}`;
  subjects.push(subject);
  return subject;
}

async function addMember(userId: string, organizationId: string, role: string) {
  await database
    .insert(member)
    .values({ id: randomUUID(), organizationId, userId, role, createdAt: new Date() });
}

async function emailOf(userId: string): Promise<string> {
  const [row] = await database.select({ email: user.email }).from(user).where(eq(user.id, userId));
  if (row === undefined) {
    throw new Error("Test user not found");
  }
  return row.email;
}

const SELLER = 0;
const SUPPLIER = 1;
const STAFF = 2;
const PASSWORDLESS = 3;
const BRIDGE = 4;
const CPF = "52998224725";

beforeAll(async () => {
  users = await createTestUsers(database, 5);
  tenants = await createTestTenants(database, 4);
  await database
    .update(organization)
    .set({ kind: "supplier" })
    .where(eq(organization.id, at(tenants.ids, SUPPLIER)));
  await addMember(at(users.ids, SELLER), at(tenants.ids, SELLER), "owner");
  await addMember(at(users.ids, SUPPLIER), at(tenants.ids, SUPPLIER), "owner");
  await addMember(at(users.ids, PASSWORDLESS), at(tenants.ids, 2), "owner");
  await addMember(at(users.ids, BRIDGE), at(tenants.ids, 3), "owner");
  await database
    .update(user)
    .set({ role: "agent" })
    .where(eq(user.id, at(users.ids, STAFF)));
  await database
    .update(user)
    .set({ emailVerified: true })
    .where(inArray(user.id, [at(users.ids, PASSWORDLESS), at(users.ids, BRIDGE)]));
  await database.insert(tenantProfile).values({ tenantId: at(tenants.ids, SELLER), cpf: CPF });
  const key = await createDeveloperApiKey(database, {
    name: "Loja Pronta",
    prefix: `sb_dev_${randomUUID().slice(0, 8)}`,
    secretHash: randomUUID(),
    scopes: ["accounts:link"],
    createdByUserId: at(users.ids, SELLER),
    expiresAt: new Date("2027-11-25T00:00:00Z"),
  });
  keyId = key.id;
});

afterAll(async () => {
  for (const subject of subjects) {
    await database.delete(partnerAccounts).where(eq(partnerAccounts.subject, subject));
    await database.delete(lojaProntaLinks).where(eq(lojaProntaLinks.subject, subject));
  }
  await tenants.cleanup();
  await users.cleanup();
  await database.$client.end();
});

describe("findEmailAccountUse", () => {
  it("finds the seller workspace an e-mail owns, in any letter case", async () => {
    const email = (await emailOf(at(users.ids, SELLER))).toUpperCase();

    const use = await findEmailAccountUse(database, email);

    expect(use).toMatchObject({
      userId: at(users.ids, SELLER),
      isStaff: false,
      supplierOrganizationId: null,
      sellerOrganizationId: at(tenants.ids, SELLER),
    });
  });

  it("marks a supplier member and a staff member", async () => {
    const supplier = await findEmailAccountUse(database, await emailOf(at(users.ids, SUPPLIER)));
    const staff = await findEmailAccountUse(database, await emailOf(at(users.ids, STAFF)));

    expect(supplier?.supplierOrganizationId).toBe(at(tenants.ids, SUPPLIER));
    expect(supplier?.sellerOrganizationId).toBeNull();
    expect(staff).toMatchObject({ isStaff: true, anyOrganizationId: null });
  });

  it("answers null for an unknown e-mail", async () => {
    const use = await findEmailAccountUse(database, `nobody-${randomUUID()}@sellbridge.test`);

    expect(use).toBeNull();
  });
});

describe("findSellersByHolderCpf", () => {
  it("finds the seller workspace whose billing holder has the CPF, with its owner", async () => {
    const matches = await findSellersByHolderCpf(database, CPF);

    expect(matches).toEqual([
      {
        organizationId: at(tenants.ids, SELLER),
        ownerUserId: at(users.ids, SELLER),
        ownerEmail: await emailOf(at(users.ids, SELLER)),
      },
    ]);
  });
});

describe("partner account decisions", () => {
  it("keeps the first decision for a subject", async () => {
    const subject = newSubject();
    const first = {
      subject,
      outcome: "needs_support" as const,
      organizationId: null,
      supportTicketId: null,
      supportReason: "loja_pronta_cpf_ambiguous" as const,
      developerApiKeyId: keyId,
      ownerConfirmed: false,
    };

    await recordPartnerAccount(database, first);
    const second = await recordPartnerAccount(database, {
      ...first,
      outcome: "created",
      organizationId: at(tenants.ids, SELLER),
    });

    expect(second.outcome).toBe("needs_support");
  });

  it("reads a subject linked by the manual claim as linked by e-mail", async () => {
    const subject = newSubject();
    await linkLojaProntaPurchase(database, {
      subject,
      userId: at(users.ids, PASSWORDLESS),
      tenantId: at(tenants.ids, 2),
    });

    const account = await findPartnerAccount(database, subject);

    expect(account).toEqual({
      outcome: "linked_by_email",
      organizationId: at(tenants.ids, 2),
      supportTicketId: null,
      ownerConfirmed: true,
    });
  });

  it("lets a linked account with no password and no 2FA enter through the bridge", async () => {
    const subject = newSubject();
    await linkLojaProntaPurchase(database, {
      subject,
      userId: at(users.ids, BRIDGE),
      tenantId: at(tenants.ids, 3),
    });

    const login = await findLojaProntaLogin(database, subject);

    expect(login).toMatchObject({
      emailVerified: true,
      twoFactorEnabled: false,
      ownerConfirmed: true,
    });
  });

  it("answers null for an unknown subject", async () => {
    const account = await findPartnerAccount(database, `lp_${randomUUID()}`);

    expect(account).toBeNull();
  });
});

describe("owner confirmation of a linked account", () => {
  it("keeps a linked account pending, closed to the bridge, until its owner confirms it", async () => {
    const subject = newSubject();
    await linkLojaProntaPurchase(database, {
      subject,
      userId: at(users.ids, SELLER),
      tenantId: at(tenants.ids, SELLER),
    });
    await recordPartnerAccount(database, {
      subject,
      outcome: "linked_by_cpf",
      organizationId: at(tenants.ids, SELLER),
      supportTicketId: null,
      supportReason: null,
      developerApiKeyId: keyId,
      ownerConfirmed: false,
    });

    const pending = await findLojaProntaLogin(database, subject);
    const confirmed = await confirmPartnerAccountOwner(database, subject, new Date());
    const after = await findLojaProntaLogin(database, subject);
    const repeat = await confirmPartnerAccountOwner(database, subject, new Date());

    expect(pending?.ownerConfirmed).toBe(false);
    expect(confirmed).toEqual({ organizationId: at(tenants.ids, SELLER) });
    expect(after?.ownerConfirmed).toBe(true);
    expect((await findPartnerAccount(database, subject))?.ownerConfirmed).toBe(true);
    expect(repeat).toBeNull();
  });

  it("starts a created account confirmed", async () => {
    const subject = newSubject();

    const stored = await recordPartnerAccount(database, {
      subject,
      outcome: "created",
      organizationId: at(tenants.ids, SELLER),
      supportTicketId: null,
      supportReason: null,
      developerApiKeyId: keyId,
      ownerConfirmed: true,
    });

    expect(stored.ownerConfirmed).toBe(true);
  });

  it("never confirms a decision that went to support", async () => {
    const subject = newSubject();
    await recordPartnerAccount(database, {
      subject,
      outcome: "needs_support",
      organizationId: null,
      supportTicketId: null,
      supportReason: "loja_pronta_cpf_ambiguous",
      developerApiKeyId: keyId,
      ownerConfirmed: false,
    });

    const confirmed = await confirmPartnerAccountOwner(database, subject, new Date());

    expect(confirmed).toBeNull();
  });
});

describe("findPartnerAccountKeyOwner", () => {
  it("answers the owner of the key that decided the subject", async () => {
    const subject = newSubject();
    await recordPartnerAccount(database, {
      subject,
      outcome: "created",
      organizationId: at(tenants.ids, SELLER),
      supportTicketId: null,
      supportReason: null,
      developerApiKeyId: keyId,
      ownerConfirmed: true,
    });

    const found = await findPartnerAccountKeyOwner(database, subject);

    expect(found).toEqual({ keyOwnerUserId: at(users.ids, SELLER) });
  });

  it("answers null for a subject with no partner decision", async () => {
    const found = await findPartnerAccountKeyOwner(database, `lp_${randomUUID()}`);

    expect(found).toBeNull();
  });
});

describe("claimPartnerIdempotencyKey", () => {
  const NOW = new Date("2026-12-10T08:00:00Z");
  const EIGHT_DAYS_MS = 8 * 24 * 60 * 60 * 1000;

  function claim(key: string, fingerprint: string, now = NOW) {
    return claimPartnerIdempotencyKey(database, {
      developerApiKeyId: keyId,
      idempotencyKey: key,
      operation: "createPartnerAccount",
      fingerprint,
      now,
    });
  }

  it("accepts the same key again with the same request", async () => {
    const key = `account:${randomUUID()}`;

    const first = await claim(key, "hash-a");
    const repeat = await claim(key, "hash-a");

    expect([first, repeat]).toEqual([true, true]);
  });

  it("refuses the same key with another request", async () => {
    const key = `account:${randomUUID()}`;
    await claim(key, "hash-a");

    const changed = await claim(key, "hash-b");

    expect(changed).toBe(false);
  });

  it("forgets a key used more than 7 days ago", async () => {
    const key = `account:${randomUUID()}`;
    await claim(key, "hash-a");

    const later = await claim(key, "hash-b", new Date(NOW.getTime() + EIGHT_DAYS_MS));

    expect(later).toBe(true);
  });
});

describe("savePublishAuthorization", () => {
  const BASE = {
    subject: "lp_authorization",
    text: "Autorizo a Loja Pronta e o SellBridge a montar e publicar minha loja na Shopee.",
    ip: "203.0.113.5",
    userAgent: "Mozilla/5.0",
  };

  it("keeps the first authorization for the same text version and replaces it for a new one", async () => {
    const organizationId = at(tenants.ids, 2);
    const first = new Date("2026-12-10T07:10:00Z");
    const repeat = new Date("2026-12-10T07:20:00Z");
    const newVersion = new Date("2026-12-11T07:00:00Z");
    const values = { ...BASE, organizationId, textVersion: "1", developerApiKeyId: keyId };

    const kept = await savePublishAuthorization(database, { ...values, acceptedAt: first });
    const same = await savePublishAuthorization(database, { ...values, acceptedAt: repeat });
    const replaced = await savePublishAuthorization(database, {
      ...values,
      textVersion: "2",
      acceptedAt: newVersion,
    });

    expect([kept, same, replaced]).toEqual([first, first, newVersion]);
    expect(await findPublishAuthorizedAt(database, organizationId)).toEqual(newVersion);
  });
});

describe("findLatestAcceptedTermsVersion", () => {
  it("answers the version the person accepted, or null", async () => {
    const before = await findLatestAcceptedTermsVersion(database, at(users.ids, PASSWORDLESS));
    await recordTermsAcceptance(database, at(users.ids, PASSWORDLESS), "2026-10-16");

    const after = await findLatestAcceptedTermsVersion(database, at(users.ids, PASSWORDLESS));

    expect([before, after]).toEqual([null, "2026-10-16"]);
  });
});
