import { randomUUID } from "node:crypto";
import type { PasswordOwner } from "@sellbridge/database/repositories";
import { describe, expect, it, vi } from "vitest";
import {
  isSharedStudentPassword,
  maySignInWithSharedPassword,
  provisionalStudentPassword,
} from "./student-password";
import { verifyAccountPasswordWith } from "./verify-account-password.server";

const sharedPassword = randomUUID();

const waitingStudent: PasswordOwner = {
  role: "user",
  banned: false,
  emailVerified: true,
  mustChangePassword: true,
  usesDefaultStudentPassword: true,
  hasSupplierProfile: false,
};

function stepsFor(owner: PasswordOwner | null, matches = true) {
  return {
    matchesHash: vi.fn<(input: { hash: string; password: string }) => Promise<boolean>>(
      async () => matches,
    ),
    sharedPassword,
    findOwner: vi.fn<(hash: string) => Promise<PasswordOwner | null>>(async () => owner),
  };
}

describe("provisionalStudentPassword", () => {
  it("gives the shared password and both flags when the server has one", () => {
    const provisional = provisionalStudentPassword(sharedPassword);

    expect(provisional).toEqual({
      flags: { mustChangePassword: true, usesDefaultStudentPassword: true },
      password: sharedPassword,
    });
  });

  it("creates the account with no password and no flags when the server has none", () => {
    const provisional = provisionalStudentPassword(undefined);

    expect(provisional).toEqual({
      flags: { mustChangePassword: false, usesDefaultStudentPassword: false },
      password: null,
    });
  });
});

describe("isSharedStudentPassword", () => {
  it("recognizes only the exact shared password", () => {
    expect(isSharedStudentPassword(sharedPassword, sharedPassword)).toBe(true);
    expect(isSharedStudentPassword(`${sharedPassword} `, sharedPassword)).toBe(false);
    expect(isSharedStudentPassword(sharedPassword, undefined)).toBe(false);
  });
});

describe("maySignInWithSharedPassword", () => {
  it("lets a plain seller waiting for her own password in", () => {
    expect(maySignInWithSharedPassword(waitingStudent)).toBe(true);
  });

  it.each([
    ["a team member", { role: "admin" }],
    ["a support agent", { role: "agent" }],
    ["a banned account", { banned: true }],
    ["an unconfirmed e-mail", { emailVerified: false }],
    ["an account that already picked its password", { mustChangePassword: false }],
    ["an account whose password is not the provisional one", { usesDefaultStudentPassword: false }],
    ["an account with a supplier profile", { hasSupplierProfile: true }],
  ])("refuses %s", (_case, change) => {
    expect(maySignInWithSharedPassword({ ...waitingStudent, ...change })).toBe(false);
  });
});

describe("verifyAccountPasswordWith", () => {
  it("accepts a person's own password without looking further", async () => {
    const steps = stepsFor(null);

    const accepted = await verifyAccountPasswordWith({ hash: "h", password: "her-own" }, steps);

    expect(accepted).toBe(true);
    expect(steps.findOwner).not.toHaveBeenCalled();
  });

  it("refuses a password that does not match the stored hash", async () => {
    const steps = stepsFor(waitingStudent, false);

    const accepted = await verifyAccountPasswordWith(
      { hash: "h", password: sharedPassword },
      steps,
    );

    expect(accepted).toBe(false);
  });

  it("accepts the shared password for a student waiting for her own", async () => {
    const steps = stepsFor(waitingStudent);

    const accepted = await verifyAccountPasswordWith(
      { hash: "h", password: sharedPassword },
      steps,
    );

    expect(accepted).toBe(true);
    expect(steps.findOwner).toHaveBeenCalledWith("h");
  });

  it("refuses the shared password once the account may no longer use it", async () => {
    const steps = stepsFor({ ...waitingStudent, role: "admin" });

    const accepted = await verifyAccountPasswordWith(
      { hash: "h", password: sharedPassword },
      steps,
    );

    expect(accepted).toBe(false);
  });

  it("refuses the shared password when no account holds that hash", async () => {
    const steps = stepsFor(null);

    const accepted = await verifyAccountPasswordWith(
      { hash: "h", password: sharedPassword },
      steps,
    );

    expect(accepted).toBe(false);
  });
});
