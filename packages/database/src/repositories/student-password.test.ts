import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { account, member, organization, session, user } from "../schema/index.ts";
import { createTestDatabase, createTestTenants, createTestUsers } from "../testing/fixtures.ts";
import { findPasswordOwner, setFirstPassword } from "./student-password.ts";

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

const STUDENT = 0;
const SUPPLIER = 1;
const CHANGED = 2;

async function addPassword(userId: string, passwordHash: string) {
  await database.insert(account).values({
    id: randomUUID(),
    userId,
    accountId: userId,
    providerId: "credential",
    password: passwordHash,
    updatedAt: new Date(),
  });
}

async function flagsOf(userId: string) {
  const [row] = await database
    .select({
      mustChangePassword: user.mustChangePassword,
      usesDefaultStudentPassword: user.usesDefaultStudentPassword,
    })
    .from(user)
    .where(eq(user.id, userId));
  return row;
}

async function addSession(userId: string): Promise<string> {
  const id = randomUUID();
  await database.insert(session).values({
    id,
    userId,
    token: randomUUID(),
    expiresAt: new Date(Date.now() + 60_000),
    updatedAt: new Date(),
  });
  return id;
}

async function sessionsOf(userId: string) {
  const rows = await database
    .select({ id: session.id })
    .from(session)
    .where(eq(session.userId, userId));
  return rows.map((row) => row.id);
}

async function passwordOf(userId: string) {
  const [row] = await database
    .select({ password: account.password })
    .from(account)
    .where(eq(account.userId, userId));
  return row?.password;
}

beforeAll(async () => {
  users = await createTestUsers(database, 3);
  tenants = await createTestTenants(database, 1);
  const provisional = { role: "user", emailVerified: true, mustChangePassword: true };
  for (const index of [STUDENT, SUPPLIER, CHANGED]) {
    await database
      .update(user)
      .set({ ...provisional, usesDefaultStudentPassword: true })
      .where(eq(user.id, at(users.ids, index)));
    await addPassword(at(users.ids, index), `hash-${at(users.ids, index)}`);
  }
  await database
    .update(organization)
    .set({ kind: "supplier" })
    .where(eq(organization.id, at(tenants.ids, 0)));
  await database.insert(member).values({
    id: randomUUID(),
    organizationId: at(tenants.ids, 0),
    userId: at(users.ids, SUPPLIER),
    role: "owner",
    createdAt: new Date(),
  });
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
});

describe("findPasswordOwner", () => {
  it("returns the student who holds the stored password, with her flags", async () => {
    const studentId = at(users.ids, STUDENT);

    const owner = await findPasswordOwner(database, `hash-${studentId}`);

    expect(owner).toEqual({
      role: "user",
      banned: false,
      emailVerified: true,
      mustChangePassword: true,
      usesDefaultStudentPassword: true,
      hasSupplierProfile: false,
      createdAt: expect.any(Date),
    });
  });

  it("says when the owner also has a supplier profile", async () => {
    const supplierId = at(users.ids, SUPPLIER);

    const owner = await findPasswordOwner(database, `hash-${supplierId}`);

    expect(owner?.hasSupplierProfile).toBe(true);
  });

  it("finds nobody for a hash no account stores", async () => {
    const owner = await findPasswordOwner(database, `hash-${randomUUID()}`);

    expect(owner).toBeNull();
  });
});

describe("setFirstPassword", () => {
  it("stores her own password, clears both flags and ends her other sessions", async () => {
    const userId = at(users.ids, CHANGED);
    const current = await addSession(userId);
    await addSession(userId);

    const changed = await setFirstPassword(database, {
      userId,
      passwordHash: "her-own-hash",
      keepSessionId: current,
    });

    expect(changed).toBe(true);
    expect(await sessionsOf(userId)).toEqual([current]);
    expect(await passwordOf(userId)).toBe("her-own-hash");
    expect(await flagsOf(userId)).toEqual({
      mustChangePassword: false,
      usesDefaultStudentPassword: false,
    });
  });

  it("changes nothing once she no longer must change it", async () => {
    const userId = at(users.ids, CHANGED);

    const changed = await setFirstPassword(database, {
      userId,
      passwordHash: "another-hash",
      keepSessionId: randomUUID(),
    });

    expect(changed).toBe(false);
    expect(await passwordOf(userId)).toBe("her-own-hash");
  });
});
