import { touchUserActivity } from "@sellbridge/database/repositories";
import { database } from "@/lib/server/database.ts";
import { logger } from "@sellbridge/shared/logger";

/** The admin behind a session opened with "Entrar como cliente", or null for the user's own. */
export function impersonatorOf(session: object): string | null {
  if (!("impersonatedBy" in session)) {
    return null;
  }
  const { impersonatedBy } = session;
  return typeof impersonatedBy === "string" && impersonatedBy.length > 0 ? impersonatedBy : null;
}

/**
 * Bookkeeping must never block a sign-in: a failure is logged and the session goes on.
 */
export async function recordActivity(userId: string): Promise<void> {
  try {
    await touchUserActivity(database, userId);
  } catch (error) {
    logger.warn("user_activity.record_failed", { userId, error });
  }
}

/** A user's own sign-in moves their "last seen"; a visit was recorded before it opened. */
export async function recordSessionStart(session: { userId: string }): Promise<void> {
  if (impersonatorOf(session) !== null) {
    return;
  }
  await recordActivity(session.userId);
}
