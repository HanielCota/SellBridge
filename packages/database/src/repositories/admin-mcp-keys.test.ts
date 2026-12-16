import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminAuditEvents } from "../schema/index.ts";
import { createTestDatabase, createTestUsers } from "../testing/fixtures.ts";
import {
  ASSISTANT_KEY_AUDIT_ACTIONS,
  countAdminMcpRequest,
  createAdminMcpKey,
  findActiveAdminMcpKey,
  revokeAdminMcpKey,
} from "./admin-mcp-keys.ts";

const database = createTestDatabase();
const otherDatabase = createTestDatabase();
let users: Awaited<ReturnType<typeof createTestUsers>>;
const NOW = new Date("2026-12-13T12:00:00Z");

beforeAll(async () => {
  users = await createTestUsers(database, 3);
});

afterAll(async () => {
  await database.delete(adminAuditEvents).where(inArray(adminAuditEvents.adminId, users.ids));
  await users.cleanup();
  await database.$client.end();
  await otherDatabase.$client.end();
});

const MAXIMUM_ACTIVE = 5;

async function createKey(expiresAt: Date, creatorIndex = 0, client = database) {
  const secretHash = randomUUID();
  const created = await createAdminMcpKey(
    client,
    {
      name: "Claude do Guilherme",
      prefix: `sb_mcp_${randomUUID().slice(0, 6)}`,
      secretHash,
      createdByUserId: users.ids[creatorIndex] ?? "",
      expiresAt,
    },
    { maximumActive: MAXIMUM_ACTIVE, now: NOW },
  );
  if (created === null) {
    throw new Error("The test creator reached the key cap");
  }
  return { ...created, secretHash };
}

function auditLinesOf(action: string, keyPrefix: string) {
  return database
    .select({ adminId: adminAuditEvents.adminId, userId: adminAuditEvents.userId })
    .from(adminAuditEvents)
    .where(
      and(
        eq(adminAuditEvents.action, action),
        eq(sql`${adminAuditEvents.details}->>'keyPrefix'`, keyPrefix),
      ),
    );
}

describe("admin MCP keys", () => {
  it("finds an active key with its creator's role", async () => {
    const key = await createKey(new Date("2027-03-13T12:00:00Z"));

    const found = await findActiveAdminMcpKey(database, key.secretHash, NOW);

    expect(found).toMatchObject({
      id: key.id,
      createdByUserId: users.ids[0],
      creatorBanned: false,
    });
  });

  it("does not find an expired key", async () => {
    const key = await createKey(new Date("2026-12-13T11:59:59Z"));

    const found = await findActiveAdminMcpKey(database, key.secretHash, NOW);

    expect(found).toBeNull();
  });

  it("does not find a key after another admin revokes it", async () => {
    const key = await createKey(new Date("2027-03-13T12:00:00Z"));

    await revokeAdminMcpKey(database, {
      id: key.id,
      revokedByUserId: users.ids[1] ?? "",
      now: NOW,
    });

    expect(await findActiveAdminMcpKey(database, key.secretHash, NOW)).toBeNull();
    await expect(
      revokeAdminMcpKey(database, { id: key.id, revokedByUserId: users.ids[1] ?? "", now: NOW }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("counts requests per key and window", async () => {
    const key = await createKey(new Date("2027-03-13T12:00:00Z"));
    const window = new Date("2026-12-13T12:00:00Z");

    await countAdminMcpRequest(database, key.id, window);
    const second = await countAdminMcpRequest(database, key.id, window);
    const nextWindow = await countAdminMcpRequest(
      database,
      key.id,
      new Date("2026-12-13T12:01:00Z"),
    );

    expect(second).toBe(2);
    expect(nextWindow).toBe(1);
  });

  it("records creating and revoking a key in the audit", async () => {
    const key = await createKey(new Date("2027-03-13T12:00:00Z"));

    await revokeAdminMcpKey(database, {
      id: key.id,
      revokedByUserId: users.ids[1] ?? "",
      now: NOW,
    });

    expect(await auditLinesOf(ASSISTANT_KEY_AUDIT_ACTIONS.created, key.prefix)).toEqual([
      { adminId: users.ids[0], userId: users.ids[0] },
    ]);
    expect(await auditLinesOf(ASSISTANT_KEY_AUDIT_ACTIONS.revoked, key.prefix)).toEqual([
      { adminId: users.ids[1], userId: users.ids[0] },
    ]);
  });

  it("never stores more than the active-key cap when many keys are created at once", async () => {
    const creator = 2;
    const attempts = Array.from({ length: MAXIMUM_ACTIVE * 2 }, (_, attempt) =>
      createKey(
        new Date("2027-03-13T12:00:00Z"),
        creator,
        attempt % 2 === 0 ? database : otherDatabase,
      ),
    );

    const results = await Promise.allSettled(attempts);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(MAXIMUM_ACTIVE);
  });
});
