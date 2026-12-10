import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, organization, tenantProfile, user } from "../schema/index.ts";
import { createTestDatabase, createTestTenants, createTestUsers } from "../testing/fixtures.ts";
import { discardNewStudentAccount } from "./loja-pronta.ts";

const database = createTestDatabase();
let users: Awaited<ReturnType<typeof createTestUsers>>;
let tenants: Awaited<ReturnType<typeof createTestTenants>>;

function at(ids: readonly string[], index: number): string {
  const id = ids[index];
  if (id === undefined) {
    throw new Error(`No test id at ${index}`);
  }
  return id;
}

async function addMember(userId: string, organizationId: string, role: string) {
  await database
    .insert(member)
    .values({ id: randomUUID(), organizationId, userId, role, createdAt: new Date() });
}

const STUDENT = 0;
const SHARED_OWNER = 1;
const TEAMMATE = 2;

beforeAll(async () => {
  users = await createTestUsers(database, 3);
  tenants = await createTestTenants(database, 2);
  await addMember(at(users.ids, STUDENT), at(tenants.ids, 0), "owner");
  await database
    .insert(tenantProfile)
    .values({ tenantId: at(tenants.ids, 0), fullName: "Aluna Teste" });
  await addMember(at(users.ids, SHARED_OWNER), at(tenants.ids, 1), "owner");
  await addMember(at(users.ids, TEAMMATE), at(tenants.ids, 1), "member");
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
});

describe("discardNewStudentAccount", () => {
  it("leaves nothing of a student account whose creation failed halfway", async () => {
    const studentId = at(users.ids, STUDENT);
    const workspaceId = at(tenants.ids, 0);

    await discardNewStudentAccount(database, studentId);

    const studentRows = await database
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, studentId));
    const workspaces = await database
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, workspaceId));
    const profiles = await database
      .select({ id: tenantProfile.tenantId })
      .from(tenantProfile)
      .where(eq(tenantProfile.tenantId, workspaceId));
    expect([studentRows, workspaces, profiles]).toEqual([[], [], []]);
  });

  it("keeps a workspace that has another member", async () => {
    const ownerId = at(users.ids, SHARED_OWNER);
    const workspaceId = at(tenants.ids, 1);

    await discardNewStudentAccount(database, ownerId);

    const workspaces = await database
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, workspaceId));
    const members = await database
      .select({ userId: member.userId })
      .from(member)
      .where(inArray(member.organizationId, [workspaceId]));
    expect(workspaces).toHaveLength(1);
    expect(members.map((row) => row.userId)).toEqual([at(users.ids, TEAMMATE)]);
  });
});
