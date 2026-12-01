import { sql } from "drizzle-orm";
import type { Database } from "../client.ts";

/** Whose ERP account: the two kinds live in different tables, so their ids get their own keys. */
export type ErpConnectionKind = "supplier" | "reseller";

/** How long a renewal waits for another one of the same account before failing. */
const LOCK_WAIT_IN_SECONDS = 20;

/**
 * Runs `refresh` while holding this ERP account's renewal lock, shared by the web app and the
 * worker. Bling invalidates a refresh token as soon as it issues the next pair: two renewals with
 * the same token at once used to leave one marking the account expired and the other losing its
 * new pair. The second renewal now waits and finds the pair the first one saved.
 *
 * The lock is held by a transaction on `lockDatabase`, a small pool of its own: a renewal waiting
 * on Bling never holds a connection the rest of the app needs.
 *
 * @throws When another renewal of the same account holds the lock for more than 20 s.
 */
export async function withErpRefreshLock<Result>(
  lockDatabase: Database,
  account: { kind: ErpConnectionKind; connectionId: string },
  refresh: () => Promise<Result>,
): Promise<Result> {
  const key = `erp-refresh:${account.kind}:${account.connectionId}`;
  return lockDatabase.transaction(async (transaction) => {
    await transaction.execute(sql.raw(`set local lock_timeout = '${LOCK_WAIT_IN_SECONDS}s'`));
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    return refresh();
  });
}
