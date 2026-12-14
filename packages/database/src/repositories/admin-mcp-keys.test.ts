import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, createTestUsers } from "../testing/fixtures.ts";
import {
  countAdminMcpRequest,
  createAdminMcpKey,
  findActiveAdminMcpKey,
  revokeAdminMcpKey,
} from "./admin-mcp-keys.ts";

const database = createTestDatabase();
let users: Awaited<ReturnType<typeof createTestUsers>>;
const NOW = new Date("2026-12-13T12:00:00Z");

beforeAll(async () => {
  users = await createTestUsers(database, 2);
});

afterAll(async () => {
  await users.cleanup();
  await database.$client.end();
});

async function createKey(expiresAt: Date) {
  const secretHash = randomUUID();
  const created = await createAdminMcpKey(database, {
    name: "Claude do Guilherme",
    prefix: `sb_mcp_${randomUUID().slice(0, 6)}`,
    secretHash,
    createdByUserId: users.ids[0] ?? "",
    expiresAt,
  });
  return { ...created, secretHash };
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
});
