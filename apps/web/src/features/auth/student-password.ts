import { createHash, timingSafeEqual } from "node:crypto";
import type { PasswordOwner } from "@sellbridge/database/repositories";

export interface StudentPasswordFlags {
  readonly mustChangePassword: boolean;
  readonly usesDefaultStudentPassword: boolean;
}

/** What a student account created by the Loja Pronta API starts with. */
export interface ProvisionalStudentPassword {
  readonly flags: StudentPasswordFlags;
  /** Null when the server has no provisional password: the account starts with none. */
  readonly password: string | null;
}

/**
 * Same as Loja Pronta: the student signs in with the provisional password Loja Pronta gives her
 * and must pick her own on that first session.
 */
export function provisionalStudentPassword(
  sharedPassword: string | undefined,
): ProvisionalStudentPassword {
  if (sharedPassword === undefined) {
    return {
      flags: { mustChangePassword: false, usesDefaultStudentPassword: false },
      password: null,
    };
  }
  return {
    flags: { mustChangePassword: true, usesDefaultStudentPassword: true },
    password: sharedPassword,
  };
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Compares in constant time; hashing first gives both sides the same length. */
export function isSharedStudentPassword(
  typed: string,
  sharedPassword: string | undefined,
): boolean {
  if (sharedPassword === undefined) {
    return false;
  }
  return timingSafeEqual(digest(typed), digest(sharedPassword));
}

/**
 * The provisional password opens only a plain seller account that still waits for its own
 * password, with a confirmed e-mail and not banned; never a team or supplier account.
 */
export function maySignInWithSharedPassword(owner: PasswordOwner): boolean {
  return (
    owner.role === "user" &&
    !owner.banned &&
    owner.emailVerified &&
    owner.mustChangePassword &&
    owner.usesDefaultStudentPassword &&
    !owner.hasSupplierProfile
  );
}
