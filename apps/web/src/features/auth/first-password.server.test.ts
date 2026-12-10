import { randomUUID } from "node:crypto";
import { PASSWORD_COMPROMISED_MESSAGE } from "@sellbridge/shared/schemas";
import { describe, expect, it, vi } from "vitest";
import {
  createOwnPassword,
  NO_VISIT_MESSAGE,
  SAME_AS_PROVISIONAL_MESSAGE,
} from "./first-password.server";

const sharedPassword = randomUUID();

type PasswordChange = { userId: string; passwordHash: string; keepSessionId: string };

function fakeSteps(options: { leaked?: boolean; changed?: boolean } = {}) {
  return {
    sharedPassword,
    isLeaked: vi.fn<(password: string) => Promise<boolean>>(async () => options.leaked ?? false),
    hash: async (password: string) => `hashed:${password}`,
    setFirstPassword: vi.fn<(change: PasswordChange) => Promise<boolean>>(
      async () => options.changed ?? true,
    ),
  };
}

const request = {
  userId: "student",
  sessionId: "current-session",
  impersonatedBy: null,
  password: "minha-senha-nova",
};

describe("createOwnPassword", () => {
  it("stores her chosen password, hashed, and keeps only this session", async () => {
    const steps = fakeSteps();

    await createOwnPassword(request, steps);

    expect(steps.setFirstPassword).toHaveBeenCalledWith({
      userId: "student",
      passwordHash: "hashed:minha-senha-nova",
      keepSessionId: "current-session",
    });
  });

  it("refuses the provisional password as her own", async () => {
    const steps = fakeSteps();

    const attempt = createOwnPassword({ ...request, password: sharedPassword }, steps);

    await expect(attempt).rejects.toThrow(SAME_AS_PROVISIONAL_MESSAGE);
    expect(steps.setFirstPassword).not.toHaveBeenCalled();
  });

  it("refuses a password found in leaks", async () => {
    const steps = fakeSteps({ leaked: true });

    const attempt = createOwnPassword(request, steps);

    await expect(attempt).rejects.toThrow(PASSWORD_COMPROMISED_MESSAGE);
    expect(steps.setFirstPassword).not.toHaveBeenCalled();
  });

  it("never sets the password during a support visit", async () => {
    const steps = fakeSteps();

    const attempt = createOwnPassword({ ...request, impersonatedBy: "agent" }, steps);

    await expect(attempt).rejects.toThrow(NO_VISIT_MESSAGE);
    expect(steps.setFirstPassword).not.toHaveBeenCalled();
  });

  it("finishes quietly when the password was already created", async () => {
    const steps = fakeSteps({ changed: false });

    const attempt = createOwnPassword(request, steps);

    await expect(attempt).resolves.toBeUndefined();
  });
});
