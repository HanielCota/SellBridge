import { randomUUID } from "node:crypto";
import { discardNewStudentAccount } from "@sellbridge/database/repositories";
import { member, organization, user } from "@sellbridge/database/schema";
import { createTestDatabase } from "@sellbridge/database/testing";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createStudentAccountWith,
  type CreateStudentAccountSteps,
} from "./create-student-account.server";

const database = createTestDatabase();

/** Inserts the user and her workspace as the sign-up does, then fails like a broken hook. */
function stepsFailingAfterInsert(failure: Error) {
  const stored = { userId: randomUUID(), organizationId: randomUUID() };
  const steps: CreateStudentAccountSteps = {
    generateUserId: () => stored.userId,
    createUser: async (newUser) => {
      const { organizationId } = stored;
      await database.insert(user).values({ ...newUser, emailVerified: true });
      await database.insert(organization).values({
        id: organizationId,
        name: newUser.name,
        slug: `aluna-${organizationId}`,
        createdAt: new Date(),
      });
      await database.insert(member).values({
        id: randomUUID(),
        organizationId,
        userId: newUser.id,
        role: "owner",
        createdAt: new Date(),
      });
      throw failure;
    },
    findOwnedWorkspace: async () => null,
    discardAccount: async (userId) => discardNewStudentAccount(database, userId),
  };
  return { steps, stored };
}

describe("createStudentAccountWith", () => {
  it("leaves no user and no workspace when a step fails after the user is stored", async () => {
    const email = `aluna-${randomUUID()}@example.com`;
    const failure = new Error("sign-up hook failed");
    const { steps, stored } = stepsFailingAfterInsert(failure);

    const attempt = createStudentAccountWith({ email, name: "Maria Silva" }, steps);

    await expect(attempt).rejects.toBe(failure);
    const users = await database.select({ id: user.id }).from(user).where(eq(user.email, email));
    const workspaces = await database
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, stored.organizationId));
    const members = await database
      .select({ id: member.id })
      .from(member)
      .where(eq(member.userId, stored.userId));
    expect([users, workspaces, members]).toEqual([[], [], []]);
  });
});
