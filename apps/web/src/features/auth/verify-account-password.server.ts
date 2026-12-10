import type { PasswordOwner } from "@sellbridge/database/repositories";
import { isSharedStudentPassword, maySignInWithSharedPassword } from "./student-password";

export interface VerifyAccountPasswordSteps {
  /** Better Auth's own check of the typed password against the stored hash. */
  matchesHash: (input: { hash: string; password: string }) => Promise<boolean>;
  sharedPassword: string | undefined;
  findOwner: (passwordHash: string) => Promise<PasswordOwner | null>;
  now: Date;
}

/**
 * Better Auth's password check, plus Loja Pronta's rule: the provisional student password only
 * counts for an account that may still use it (`maySignInWithSharedPassword`).
 */
export async function verifyAccountPasswordWith(
  input: { hash: string; password: string },
  steps: VerifyAccountPasswordSteps,
): Promise<boolean> {
  const matches = await steps.matchesHash(input);
  if (!matches) {
    return false;
  }
  if (!isSharedStudentPassword(input.password, steps.sharedPassword)) {
    return true;
  }
  const owner = await steps.findOwner(input.hash);
  return owner !== null && maySignInWithSharedPassword(owner, steps.now);
}
