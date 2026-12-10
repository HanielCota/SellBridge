import { logger } from "@sellbridge/shared/logger";
import { provisionalStudentPassword, type StudentPasswordFlags } from "../auth/student-password";

/** What creating a student account needs, so a failure halfway can be tested for real. */
export interface CreateStudentAccountSteps {
  /** A new user id, chosen before the insert so a failure can still be cleaned up. */
  generateUserId: () => string;
  /** Inserts the user; the sign-up hook then creates her seller workspace. */
  createUser: (
    user: { id: string; email: string; name: string } & StudentPasswordFlags,
  ) => Promise<void>;
  /** Loja Pronta's provisional student password; undefined leaves the account without one. */
  sharedPassword: string | undefined;
  /** Stores the password (hashed) as her e-mail and password sign-in. */
  addPassword: (userId: string, password: string) => Promise<void>;
  findOwnedWorkspace: (userId: string) => Promise<{ tenantId: string } | null>;
  /** Removes the user and the workspaces only she belongs to. */
  discardAccount: (userId: string) => Promise<void>;
}

async function discardQuietly(steps: CreateStudentAccountSteps, userId: string) {
  try {
    await steps.discardAccount(userId);
  } catch (error) {
    logger.error("partner_accounts.discard_failed", { userId, error });
  }
}

/**
 * Creates the student's user and seller workspace, all or nothing: when any part fails, whatever
 * was already stored is removed and the error goes on.
 */
export async function createStudentAccountWith(
  student: { email: string; name: string },
  steps: CreateStudentAccountSteps,
): Promise<{ userId: string; organizationId: string }> {
  const userId = steps.generateUserId();
  const provisional = provisionalStudentPassword(steps.sharedPassword);
  try {
    await steps.createUser({
      id: userId,
      email: student.email,
      name: student.name,
      ...provisional.flags,
    });
    if (provisional.password !== null) {
      await steps.addPassword(userId, provisional.password);
    }
    const workspace = await steps.findOwnedWorkspace(userId);
    if (workspace === null) {
      throw new Error("The new student account has no seller workspace");
    }
    logger.info("partner_accounts.student_created", { userId });
    return { userId, organizationId: workspace.tenantId };
  } catch (error) {
    await discardQuietly(steps, userId);
    throw error;
  }
}
