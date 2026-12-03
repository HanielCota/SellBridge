import { createDatabase, type Database } from "@sellbridge/database/client";
import { environment } from "@/lib/server/environment";

declare global {
  var sellbridgeErpRefreshLockDatabase: Database | undefined;
}

let productionPool: Database | undefined;

/** Renewal locks wait on Bling: they must not take connections from the app's pool. */
export function erpRefreshLockDatabase(): Database {
  const existing = productionPool ?? globalThis.sellbridgeErpRefreshLockDatabase;
  if (existing !== undefined) {
    return existing;
  }

  const created = createDatabase(environment.DATABASE_URL, {
    maxConnections: 2,
    applicationName: "sellbridge-erp-refresh-lock",
  });

  if (environment.NODE_ENV === "production") {
    productionPool = created;
    return created;
  }

  globalThis.sellbridgeErpRefreshLockDatabase = created;
  return created;
}
