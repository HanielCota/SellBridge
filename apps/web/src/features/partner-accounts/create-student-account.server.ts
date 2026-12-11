import { logger } from "@sellbridge/shared/logger";

/** What creating a student account needs, so a failure halfway can be tested for real. */
export interface CreateStudentAccountSteps {
  /** A new user id, chosen before the insert so a failure can still be cleaned up. */
  generateUserId: () => string;
  /** Inserts the user; the sign-up hook then creates her seller workspace. */
  createUser: (user: { id: string; email: string; name: string }) => Promise<void>;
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
  try {
    await steps.createUser({
      id: userId,
      email: student.email,
      name: student.name,
    });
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
