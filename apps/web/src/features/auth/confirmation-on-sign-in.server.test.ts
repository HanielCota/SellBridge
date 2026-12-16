import { createEmailVerificationToken } from "better-auth/api";
import { describe, expect, it, vi } from "vitest";
import { CONFIRMATION_TOKEN_HEADER } from "./confirmation-landing.ts";
import { confirmEmailOnSignIn, confirmedEmailOf } from "./confirmation-on-sign-in.server.ts";

const SECRET = "test-secret-with-enough-length-0123456789";
const OWNER = { id: "user-1", email: "Dona@Example.com", emailVerified: false };

function headersWith(token: string): Headers {
  return new Headers({ [CONFIRMATION_TOKEN_HEADER]: token });
}

async function signInWith(token: string | null, account = OWNER) {
  const markConfirmed = vi.fn<(userId: string) => Promise<void>>(async () => undefined);
  await confirmEmailOnSignIn({
    headers: token === null ? new Headers() : headersWith(token),
    secret: SECRET,
    findAccount: async () => account,
    markConfirmed,
  });
  return markConfirmed;
}

describe("confirmEmailOnSignIn", () => {
  it("confirms the account when the password sign-in carries its own link token", async () => {
    const token = await createEmailVerificationToken(SECRET, "dona@example.com");

    const markConfirmed = await signInWith(token);

    expect(markConfirmed).toHaveBeenCalledWith("user-1");
  });

  it("leaves the account unconfirmed without the link token", async () => {
    const markConfirmed = await signInWith(null);

    expect(markConfirmed).not.toHaveBeenCalled();
  });

  it("does not confirm an account with another e-mail's token", async () => {
    const token = await createEmailVerificationToken(SECRET, "outra@example.com");

    const markConfirmed = await signInWith(token);

    expect(markConfirmed).not.toHaveBeenCalled();
  });

  it("does not confirm with a token signed by another secret", async () => {
    const token = await createEmailVerificationToken(
      "another-secret-with-enough-length-98765",
      "dona@example.com",
    );

    const markConfirmed = await signInWith(token);

    expect(markConfirmed).not.toHaveBeenCalled();
  });

  it("leaves an account that is already confirmed as it is", async () => {
    const token = await createEmailVerificationToken(SECRET, "dona@example.com");

    const markConfirmed = await signInWith(token, { ...OWNER, emailVerified: true });

    expect(markConfirmed).not.toHaveBeenCalled();
  });
});

describe("confirmedEmailOf", () => {
  it("reads the e-mail of a sign-up confirmation token", async () => {
    const token = await createEmailVerificationToken(SECRET, "dona@example.com");

    expect(await confirmedEmailOf(token, SECRET)).toBe("dona@example.com");
  });

  it("ignores an e-mail change token, which Better Auth handles itself", async () => {
    const token = await createEmailVerificationToken(
      SECRET,
      "dona@example.com",
      "nova@example.com",
      3600,
      { requestType: "change-email-verification", userId: "user-1" },
    );

    expect(await confirmedEmailOf(token, SECRET)).toBeNull();
  });

  it("ignores an expired token", async () => {
    const token = await createEmailVerificationToken(SECRET, "dona@example.com", undefined, -60);

    expect(await confirmedEmailOf(token, SECRET)).toBeNull();
  });

  it("ignores a missing, empty or oversized token", async () => {
    expect(await confirmedEmailOf(null, SECRET)).toBeNull();
    expect(await confirmedEmailOf("", SECRET)).toBeNull();
    expect(await confirmedEmailOf("a".repeat(5_000), SECRET)).toBeNull();
  });
});
