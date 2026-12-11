import { createDatabase, type Database } from "@sellbridge/database/client";
import { sql } from "drizzle-orm";
import { environment } from "@/lib/server/environment";

declare global {
  var sellbridgePartnerAccountLockDatabase: Database | undefined;
}

let productionPool: Database | undefined;

function lockDatabase(): Database {
  const existing = productionPool ?? globalThis.sellbridgePartnerAccountLockDatabase;
  if (existing !== undefined) {
    return existing;
  }

  const created = createDatabase(environment.DATABASE_URL, {
    maxConnections: 2,
    applicationName: "sellbridge-partner-account-lock",
  });
  if (environment.NODE_ENV === "production") {
    productionPool = created;
    return created;
  }
  globalThis.sellbridgePartnerAccountLockDatabase = created;
  return created;
}

/**
 * Serializes matching and provisioning across web processes. Lock waiters use a separate pool
 * so Better Auth and the decision transaction can still make progress.
 */
export async function withPartnerAccountLock<Result>(
  student: { subject: string; email: string },
  decide: () => Promise<Result>,
): Promise<Result> {
  return lockDatabase().transaction(async (transaction) => {
    await transaction.execute(sql`set local lock_timeout = '20s'`);
    // Every request takes the subject lock before the email lock.
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtext('partner-account-subject'), hashtext(${student.subject}))`,
    );
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtext('partner-account-email'), hashtext(${student.email}))`,
    );
    return decide();
  });
}
