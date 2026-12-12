import { createDatabase, type Database } from "@sellbridge/database/client";
import { lockPartnerIdentity } from "@sellbridge/database/repositories/partner-account-lock";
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
  return lockPartnerIdentity(lockDatabase(), student, decide);
}
