import { forbiddenError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { PASSWORD_COMPROMISED_MESSAGE } from "@sellbridge/shared/schemas";
import { isSharedStudentPassword } from "./student-password";

export const SAME_AS_PROVISIONAL_MESSAGE =
  "Essa é a senha provisória da Loja Pronta. Escolha uma senha só sua.";
export const NO_VISIT_MESSAGE = "Só a própria cliente pode criar a senha dela.";

export interface FirstPasswordSteps {
  sharedPassword: string | undefined;
  isLeaked: (password: string) => Promise<boolean>;
  hash: (password: string) => Promise<string>;
  setFirstPassword: (change: {
    userId: string;
    passwordHash: string;
    keepSessionId: string;
  }) => Promise<boolean>;
}

/**
 * Swaps the provisional student password for the one she chose (`mustChangePassword`). Refused
 * during a support visit, for the provisional password itself and for a leaked one.
 */
export async function createOwnPassword(
  request: { userId: string; sessionId: string; impersonatedBy: string | null; password: string },
  steps: FirstPasswordSteps,
): Promise<void> {
  if (request.impersonatedBy !== null) {
    throw forbiddenError(NO_VISIT_MESSAGE);
  }
  if (isSharedStudentPassword(request.password, steps.sharedPassword)) {
    throw validationError(SAME_AS_PROVISIONAL_MESSAGE);
  }
  if (await steps.isLeaked(request.password)) {
    throw validationError(PASSWORD_COMPROMISED_MESSAGE);
  }
  const changed = await steps.setFirstPassword({
    userId: request.userId,
    passwordHash: await steps.hash(request.password),
    keepSessionId: request.sessionId,
  });
  // A second click after the first one saved: the page just moves on.
  if (!changed) {
    return;
  }
  logger.info("auth.first_password_created", { userId: request.userId });
}
