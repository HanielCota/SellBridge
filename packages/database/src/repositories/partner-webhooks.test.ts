import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  developerApiKeys,
  developerStoreSetups,
  member,
  partnerAccounts,
  partnerWebhookDeliveries,
  partnerWebhookEndpoints,
} from "../schema/index.ts";
import { createTestDatabase, createTestTenants, createTestUsers } from "../testing/fixtures.ts";
import { createDeveloperApiKey } from "./developer-api-keys.ts";
import {
  claimPartnerShopeeConnection,
  createPartnerShopeeConnection,
} from "./partner-shopee-connections.ts";
import { lockRunningAutomaticSetup, recordSetupProgressNotified } from "./partner-store-setups.ts";
import {
  claimDuePartnerDeliveries,
  deletePartnerWebhookEndpoint,
  findPartnerEndpointForSubject,
  insertPartnerDelivery,
  markPartnerDeliveryAttemptFailed,
  markPartnerDeliveryDelivered,
  savePartnerWebhookEndpoint,
} from "./partner-webhooks.ts";

const database = createTestDatabase();
let users: Awaited<ReturnType<typeof createTestUsers>>;
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
const keyIds: string[] = [];
const subjects: string[] = [];

function first(ids: readonly string[]): string {
  const id = ids[0];
  if (id === undefined) {
    throw new Error("No test id");
  }
  return id;
}

async function newKey(ownerId = first(users.ids)): Promise<string> {
  const key = await createDeveloperApiKey(database, {
    name: "Loja Pronta",
    prefix: `sb_dev_${randomUUID().slice(0, 8)}`,
    secretHash: randomUUID(),
    scopes: ["webhooks:manage"],
    createdByUserId: ownerId,
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  keyIds.push(key.id);
  return key.id;
}

function newSubject(): string {
  const subject = `lp_${randomUUID()}`;
  subjects.push(subject);
  return subject;
}

beforeAll(async () => {
  users = await createTestUsers(database, 2);
  tenants = await createTestTenants(database, 1);
  await database.insert(member).values({
    id: randomUUID(),
    organizationId: first(tenants.ids),
    userId: first(users.ids),
    role: "owner",
    createdAt: new Date(),
  });
});

afterAll(async () => {
  for (const subject of subjects) {
    await database.delete(partnerAccounts).where(eq(partnerAccounts.subject, subject));
  }
  for (const keyId of keyIds) {
    await database.delete(developerApiKeys).where(eq(developerApiKeys.id, keyId));
  }
  await tenants.cleanup();
  await users.cleanup();
  await database.$client.end();
});

describe("savePartnerWebhookEndpoint", () => {
  it("keeps the stored secret when the address changes without a new one", async () => {
    const keyId = await newKey();
    const now = new Date("2026-12-10T07:00:00Z");
    await savePartnerWebhookEndpoint(database, {
      developerApiKeyId: keyId,
      url: "https://a.example/events",
      secretEnc: "first-secret",
      now,
    });

    const changed = await savePartnerWebhookEndpoint(database, {
      developerApiKeyId: keyId,
      url: "https://a.example/other",
      secretEnc: null,
      now,
    });

    const endpoint = await findPartnerEndpointForSubject(database, "unused", keyId);
    expect(endpoint?.id).toBe(changed.id);
    expect(changed.url).toBe("https://a.example/other");
  });

  it("refuses to create an endpoint without a secret", async () => {
    const keyId = await newKey();

    const saving = savePartnerWebhookEndpoint(database, {
      developerApiKeyId: keyId,
      url: "https://a.example/events",
      secretEnc: null,
      now: new Date(),
    });

    await expect(saving).rejects.toThrow("needs a secret");
  });
});

describe("findPartnerEndpointForSubject", () => {
  it("finds the endpoint of the key that linked the student", async () => {
    const keyId = await newKey();
    const subject = newSubject();
    const saved = await savePartnerWebhookEndpoint(database, {
      developerApiKeyId: keyId,
      url: "https://a.example/events",
      secretEnc: "secret",
      now: new Date(),
    });
    await database.insert(partnerAccounts).values({
      subject,
      outcome: "created",
      organizationId: first(tenants.ids),
      developerApiKeyId: keyId,
    });

    const endpoint = await findPartnerEndpointForSubject(database, subject, null);

    expect(endpoint?.id).toBe(saved.id);
  });

  it("stops sending to the endpoint of a revoked key", async () => {
    const keyId = await newKey();
    const subject = newSubject();
    const saved = await savePartnerWebhookEndpoint(database, {
      developerApiKeyId: keyId,
      url: "https://revoked.example/events",
      secretEnc: "secret",
      now: new Date(),
    });
    await database.insert(partnerAccounts).values({
      subject,
      outcome: "created",
      organizationId: first(tenants.ids),
      developerApiKeyId: keyId,
    });
    await database
      .update(developerApiKeys)
      .set({ revokedAt: new Date() })
      .where(eq(developerApiKeys.id, keyId));

    const bySubject = await findPartnerEndpointForSubject(database, subject, null);
    const byKey = await findPartnerEndpointForSubject(database, subject, keyId);

    expect(bySubject?.id).not.toBe(saved.id);
    expect(byKey?.id).not.toBe(saved.id);
  });

  it("sends to the endpoint of a newer key of the same partner", async () => {
    const oldKeyId = await newKey();
    const newKeyId = await newKey();
    const subject = newSubject();
    const saved = await savePartnerWebhookEndpoint(database, {
      developerApiKeyId: newKeyId,
      url: "https://rotated.example/events",
      secretEnc: "secret",
      now: new Date(),
    });
    await database.insert(partnerAccounts).values({
      subject,
      outcome: "created",
      organizationId: first(tenants.ids),
      developerApiKeyId: oldKeyId,
    });

    const endpoint = await findPartnerEndpointForSubject(database, subject, null);

    expect(endpoint?.id).toBe(saved.id);
  });

  it("keeps another partner's student events away from the only endpoint", async () => {
    await database
      .delete(partnerWebhookEndpoints)
      .where(inArray(partnerWebhookEndpoints.developerApiKeyId, keyIds));
    const firstPartnerKeyId = await newKey();
    await savePartnerWebhookEndpoint(database, {
      developerApiKeyId: firstPartnerKeyId,
      url: "https://first-partner.example/events",
      secretEnc: "secret",
      now: new Date(),
    });
    const secondOwnerId = users.ids[1];
    if (secondOwnerId === undefined) {
      throw new Error("No second test user");
    }
    const secondPartnerKeyId = await newKey(secondOwnerId);
    const subject = newSubject();
    await database.insert(partnerAccounts).values({
      subject,
      outcome: "created",
      organizationId: first(tenants.ids),
      developerApiKeyId: secondPartnerKeyId,
    });

    const endpoint = await findPartnerEndpointForSubject(database, subject, null);

    expect(endpoint).toBeNull();
  });
});

describe("partner deliveries", () => {
  it.each([{ revokedAt: new Date() }, { expiresAt: new Date() }])(
    "does not route or claim deliveries for an inactive key (%j)",
    async (disabled) => {
      const keyId = await newKey();
      const subject = newSubject();
      const endpoint = await savePartnerWebhookEndpoint(database, {
        developerApiKeyId: keyId,
        url: "https://a.example/events",
        secretEnc: "secret",
        now: new Date(),
      });
      const id = await insertPartnerDelivery(database, {
        endpointId: endpoint.id,
        type: "account.confirmed",
        subject,
        organizationId: null,
        data: {},
      });
      await database.update(developerApiKeys).set(disabled).where(eq(developerApiKeys.id, keyId));

      await expect(findPartnerEndpointForSubject(database, subject, keyId)).resolves.toBeNull();
      const due = await claimDuePartnerDeliveries(database, {
        now: new Date(Date.now() + 1_000),
        limit: 1_000,
        leaseMilliseconds: 60_000,
      });
      expect(due.map((delivery) => delivery.id)).not.toContain(id);
    },
  );

  it("leases a due delivery once and retries it after a failure", async () => {
    const keyId = await newKey();
    const endpoint = await savePartnerWebhookEndpoint(database, {
      developerApiKeyId: keyId,
      url: "https://a.example/events",
      secretEnc: "secret",
      now: new Date(),
    });
    const id = await insertPartnerDelivery(database, {
      endpointId: endpoint.id,
      type: "store.connected",
      subject: newSubject(),
      organizationId: null,
      data: { connectionId: "c" },
    });
    const now = new Date(Date.now() + 1_000);

    const claimed = await claimDuePartnerDeliveries(database, {
      now,
      limit: 1_000,
      leaseMilliseconds: 60_000,
    });
    const again = await claimDuePartnerDeliveries(database, {
      now,
      limit: 1_000,
      leaseMilliseconds: 60_000,
    });
    await markPartnerDeliveryAttemptFailed(database, id, {
      attempts: 1,
      statusCode: 500,
      error: "HTTP 500",
      nextAttemptAt: now,
    });
    const retried = await claimDuePartnerDeliveries(database, {
      now,
      limit: 1_000,
      leaseMilliseconds: 60_000,
    });
    await markPartnerDeliveryDelivered(database, id, { attempts: 2, statusCode: 200, now });

    expect(claimed.some((delivery) => delivery.id === id)).toBe(true);
    expect(again.some((delivery) => delivery.id === id)).toBe(false);
    expect(retried.find((delivery) => delivery.id === id)?.attempts).toBe(1);
    const [stored] = await database
      .select({ status: partnerWebhookDeliveries.status })
      .from(partnerWebhookDeliveries)
      .where(eq(partnerWebhookDeliveries.id, id));
    expect(stored?.status).toBe("delivered");
  });

  it("marks a delivery failed when no attempt is left", async () => {
    const keyId = await newKey();
    const endpoint = await savePartnerWebhookEndpoint(database, {
      developerApiKeyId: keyId,
      url: "https://a.example/events",
      secretEnc: "secret",
      now: new Date(),
    });
    const id = await insertPartnerDelivery(database, {
      endpointId: endpoint.id,
      type: "setup.failed",
      subject: newSubject(),
      organizationId: null,
      data: {},
    });

    await markPartnerDeliveryAttemptFailed(database, id, {
      attempts: 6,
      statusCode: null,
      error: "timeout",
      nextAttemptAt: null,
    });

    const [stored] = await database
      .select({ status: partnerWebhookDeliveries.status })
      .from(partnerWebhookDeliveries)
      .where(eq(partnerWebhookDeliveries.id, id));
    expect(stored?.status).toBe("failed");
  });

  it("drops pending deliveries when the endpoint is removed", async () => {
    const keyId = await newKey();
    const endpoint = await savePartnerWebhookEndpoint(database, {
      developerApiKeyId: keyId,
      url: "https://a.example/events",
      secretEnc: "secret",
      now: new Date(),
    });
    const id = await insertPartnerDelivery(database, {
      endpointId: endpoint.id,
      type: "store.connected",
      subject: newSubject(),
      organizationId: null,
      data: {},
    });

    const removed = await deletePartnerWebhookEndpoint(database, keyId);

    const rows = await database
      .select({ id: partnerWebhookDeliveries.id })
      .from(partnerWebhookDeliveries)
      .where(eq(partnerWebhookDeliveries.id, id));
    expect(removed).toBe(true);
    expect(rows).toEqual([]);
  });
});

describe("lockRunningAutomaticSetup", () => {
  it("lets one worker record progress and skips a finished setup", async () => {
    const setupId = randomUUID();
    const now = new Date();
    await database.insert(developerStoreSetups).values({
      id: setupId,
      keyId: await newKey(),
      idempotencyKey: setupId,
      fingerprint: setupId,
      plan: { subject: newSubject(), supplierId: randomUUID(), products: [] },
      tenantId: first(tenants.ids),
      mode: "automatic",
      approvedAt: now,
      expiresAt: new Date(Date.now() + 60_000),
    });

    await database.transaction(async (transaction) => {
      await expect(lockRunningAutomaticSetup(transaction, setupId)).resolves.toMatchObject({
        id: setupId,
      });
      await expect(
        database.transaction(async (other) => lockRunningAutomaticSetup(other, setupId)),
      ).resolves.toBeNull();
      await recordSetupProgressNotified(transaction, setupId, { productIds: [], finishedAt: now });
    });

    await expect(
      database.transaction(async (transaction) => lockRunningAutomaticSetup(transaction, setupId)),
    ).resolves.toBeNull();
  });
});

describe("claimPartnerShopeeConnection", () => {
  it("lets only the first callback take a connection", async () => {
    const keyId = await newKey();
    const stateHash = randomUUID();
    await createPartnerShopeeConnection(database, {
      developerApiKeyId: keyId,
      subject: newSubject(),
      organizationId: first(tenants.ids),
      userId: first(users.ids),
      stateHash,
      codeVerifier: "verifier",
      returnUrl: "https://a.example/retorno",
      expiresAt: new Date(Date.now() + 60_000),
    });

    const firstClaim = await claimPartnerShopeeConnection(database, stateHash, new Date());
    const secondClaim = await claimPartnerShopeeConnection(database, stateHash, new Date());

    expect(firstClaim?.stateHash).toBe(stateHash);
    expect(secondClaim).toBeNull();
  });
});
