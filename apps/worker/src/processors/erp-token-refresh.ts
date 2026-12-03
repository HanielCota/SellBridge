import type { Database } from "@sellbridge/database";
import {
  findErpConnection,
  findErpConnectionsExpiringBefore,
  findResellerErpConnection,
  findResellerErpConnectionsExpiringBefore,
  recordErpRefreshFailure,
  recordResellerErpRefreshFailure,
  rotateErpTokens,
  rotateResellerErpTokens,
  withErpRefreshLock,
  type ErpConnectionKind,
} from "@sellbridge/database/repositories";
import { isMarketplaceAuthError, type FetchLike } from "@sellbridge/marketplaces";
import {
  BLING_RECONNECT_MESSAGE,
  refreshBlingTokens,
  type BlingAppCredentials,
} from "@sellbridge/marketplaces/bling";
import { userMessageOr } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";

export interface ErpTokenRefreshDependencies {
  readonly database: Database;
  /** A small pool of its own for the Bling renewal lock (`withErpRefreshLock`). */
  readonly refreshLockDatabase: Database;
  readonly cipher: TokenCipher;
  /** Null while the Bling app keys are not configured: nothing is refreshed. */
  readonly blingCredentials: BlingAppCredentials | null;
  readonly fetchImplementation: FetchLike;
}

export interface ErpTokenRefreshSummary {
  refreshed: number;
  expired: number;
  failed: number;
  superseded: number;
}

/** Bling access tokens last 6 hours; the job runs every 10 minutes and renews the last 30. */
const REFRESH_WINDOW_IN_MS = 30 * 60 * 1000;

const PASSING_FAILURE_MESSAGE = "Falha ao renovar o acesso ao Bling; tentaremos de novo";

/** A connection to renew, a supplier's or a reseller's, with how its table saves the outcome. */
interface RefreshTarget {
  readonly id: string;
  readonly kind: ErpConnectionKind;
  readonly refreshTokenEnc: string | null;
  /** The refresh token saved now, read again once this renewal holds the account's lock. */
  readonly savedRefreshTokenEnc: (database: Database) => Promise<string | null>;
  /** Who owns it, for the logs: `{ supplierId }` or `{ tenantId }`. */
  readonly owner: Readonly<Record<string, string>>;
  readonly rotate: typeof rotateErpTokens;
  readonly recordFailure: typeof recordErpRefreshFailure;
}

type RenewalDependencies = ErpTokenRefreshDependencies & { blingCredentials: BlingAppCredentials };

async function refreshOne(
  dependencies: RenewalDependencies,
  connection: RefreshTarget,
): Promise<keyof ErpTokenRefreshSummary> {
  const refreshTokenEnc = connection.refreshTokenEnc;
  if (refreshTokenEnc === null) {
    logger.warn("erp.token_refresh_skipped", {
      connectionId: connection.id,
      ...connection.owner,
      reason: "missing_refresh_token",
    });
    return "failed";
  }
  // A renewal of the same account on demand (web or worker) waits, and the other way round.
  return withErpRefreshLock(
    dependencies.refreshLockDatabase,
    { kind: connection.kind, connectionId: connection.id },
    async () => {
      const saved = await connection.savedRefreshTokenEnc(dependencies.database);
      // Another renewal finished while this one waited: Bling already spent this refresh token.
      if (saved !== refreshTokenEnc) {
        return "superseded";
      }
      return renewHeld(dependencies, connection, refreshTokenEnc);
    },
  );
}

async function renewHeld(
  dependencies: RenewalDependencies,
  connection: RefreshTarget,
  refreshTokenEnc: string,
): Promise<keyof ErpTokenRefreshSummary> {
  try {
    const tokens = await refreshBlingTokens(
      {
        fetchImplementation: dependencies.fetchImplementation,
        credentials: dependencies.blingCredentials,
      },
      dependencies.cipher.decrypt(refreshTokenEnc),
    );
    const swapped = await connection.rotate(dependencies.database, {
      connectionId: connection.id,
      previousRefreshTokenEnc: refreshTokenEnc,
      tokens: {
        accessTokenEnc: dependencies.cipher.encrypt(tokens.accessToken),
        refreshTokenEnc: dependencies.cipher.encrypt(tokens.refreshToken),
        expiresAt: tokens.expiresAt,
      },
    });
    return swapped ? "refreshed" : "superseded";
  } catch (error) {
    // Only a refused refresh token expires the connection; an outage keeps it and tries again.
    const expired = isMarketplaceAuthError(error);
    const recorded = await connection.recordFailure(dependencies.database, {
      connectionId: connection.id,
      refreshTokenEnc,
      lastError: expired ? BLING_RECONNECT_MESSAGE : userMessageOr(error, PASSING_FAILURE_MESSAGE),
      expired,
    });
    logger.warn("erp.token_refresh_failed", {
      connectionId: connection.id,
      ...connection.owner,
      expired,
      error,
    });
    if (!recorded) {
      return "superseded";
    }
    return expired ? "expired" : "failed";
  }
}

/** The suppliers' and the resellers' ERP accounts whose access token expires soon. */
async function expiringConnections(database: Database): Promise<RefreshTarget[]> {
  const threshold = new Date(Date.now() + REFRESH_WINDOW_IN_MS);
  const [suppliers, resellers] = await Promise.all([
    findErpConnectionsExpiringBefore(database, threshold),
    findResellerErpConnectionsExpiringBefore(database, threshold),
  ]);
  return [
    ...suppliers.map((connection) => ({
      id: connection.id,
      kind: "supplier" as const,
      refreshTokenEnc: connection.refreshTokenEnc,
      savedRefreshTokenEnc: async (reader: Database) =>
        (
          await findErpConnection(reader, {
            supplierId: connection.supplierId,
            provider: connection.provider,
          })
        )?.refreshTokenEnc ?? null,
      owner: { supplierId: connection.supplierId },
      rotate: rotateErpTokens,
      recordFailure: recordErpRefreshFailure,
    })),
    ...resellers.map((connection) => ({
      id: connection.id,
      kind: "reseller" as const,
      refreshTokenEnc: connection.refreshTokenEnc,
      savedRefreshTokenEnc: async (reader: Database) =>
        (
          await findResellerErpConnection(reader, {
            tenantId: connection.tenantId,
            provider: connection.provider,
          })
        )?.refreshTokenEnc ?? null,
      owner: { tenantId: connection.tenantId },
      rotate: rotateResellerErpTokens,
      recordFailure: recordResellerErpRefreshFailure,
    })),
  ];
}

/** Renews the ERP accounts' tokens before they expire, one by one (Bling: 20 token calls/min). */
export function createErpTokenRefreshProcessor(dependencies: ErpTokenRefreshDependencies) {
  return async function processErpTokenRefresh(): Promise<ErpTokenRefreshSummary> {
    const summary: ErpTokenRefreshSummary = { refreshed: 0, expired: 0, failed: 0, superseded: 0 };
    const credentials = dependencies.blingCredentials;
    if (credentials === null) {
      return summary;
    }
    const expiring = await expiringConnections(dependencies.database);
    for (const connection of expiring) {
      const outcome = await refreshOne(
        { ...dependencies, blingCredentials: credentials },
        connection,
      );
      summary[outcome] += 1;
    }
    if (expiring.length > 0) {
      logger.info("erp.token_refresh_run", { ...summary });
    }
    return summary;
  };
}

function asError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}

/**
 * Runs the store and the ERP token refreshes of one job independently, so a failure in one never
 * keeps the other from renewing its tokens. The first failure is thrown once both have run.
 */
export async function runTokenRefreshes<Stores, Erp>(refreshes: {
  stores: () => Promise<Stores>;
  erp: () => Promise<Erp>;
}): Promise<{ stores: Stores; erp: Erp }> {
  const [stores, erp] = await Promise.allSettled([refreshes.stores(), refreshes.erp()]);
  if (stores.status === "rejected") {
    if (erp.status === "rejected") {
      // Only one error fails the job; the ERP one is logged so it is not lost.
      logger.error("erp.token_refresh_job_failed", { error: asError(erp.reason) });
    }
    throw asError(stores.reason);
  }
  if (erp.status === "rejected") {
    throw asError(erp.reason);
  }
  return { stores: stores.value, erp: erp.value };
}
