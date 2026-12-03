import type { Database } from "@sellbridge/database";
import {
  findErpConnection,
  findResellerErpConnection,
  markErpPermissionMissing,
  recordErpRefreshFailure,
  recordResellerErpRefreshFailure,
  rotateErpTokens,
  rotateResellerErpTokens,
  withErpRefreshLock,
} from "@sellbridge/database/repositories";
import type { FetchLike } from "@sellbridge/marketplaces";
import {
  createBlingClient,
  storedBlingAccess,
  type BlingAppCredentials,
  type BlingClient,
  type BlingRateLimiter,
} from "@sellbridge/marketplaces/bling";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";

/** What the worker's Bling jobs need; the credentials are null while the app keys are unset. */
export interface ErpBlingDependencies {
  readonly database: Database;
  /** A small pool of its own for the Bling renewal lock (`withErpRefreshLock`). */
  readonly refreshLockDatabase: Database;
  readonly cipher: TokenCipher;
  readonly blingCredentials: BlingAppCredentials | null;
  readonly limiter: BlingRateLimiter;
  readonly fetchImplementation: FetchLike;
  /** Aborted when the worker starts shutting down: sweeps start no new Bling movement. */
  readonly stopSignal?: AbortSignal;
}

/** A Bling client on the supplier's saved connection, renewing and saving its tokens. */
export function supplierBlingClient(
  dependencies: ErpBlingDependencies & { blingCredentials: BlingAppCredentials },
  supplierId: string,
  expectedConnectedAt?: Date,
): BlingClient {
  const { database } = dependencies;
  return createBlingClient({
    http: { fetchImplementation: dependencies.fetchImplementation },
    limiter: dependencies.limiter,
    access: storedBlingAccess({
      accountKey: supplierId,
      credentials: dependencies.blingCredentials,
      cipher: dependencies.cipher,
      fetchImplementation: dependencies.fetchImplementation,
      store: {
        load: async () => {
          const connection = await findErpConnection(database, { supplierId, provider: "bling" });

          if (
            expectedConnectedAt !== undefined &&
            connection?.connectedAt.getTime() !== expectedConnectedAt.getTime()
          ) {
            return null;
          }

          return connection;
        },
        rotate: async (connectionId, previousRefreshTokenEnc, tokens) =>
          rotateErpTokens(database, { connectionId, previousRefreshTokenEnc, tokens }),
        markExpired: async (connectionId, refreshTokenEnc, lastError) => {
          await recordErpRefreshFailure(database, {
            connectionId,
            refreshTokenEnc,
            lastError,
            expired: true,
          });
        },
        withRefreshLock: async (connectionId, refresh) =>
          withErpRefreshLock(
            dependencies.refreshLockDatabase,
            { kind: "supplier", connectionId },
            refresh,
          ),
        markPermissionMissing: async (connectionId, accessTokenEnc) => {
          await markErpPermissionMissing(database, {
            connectionId,
            accessTokenEnc,
            now: new Date(),
          });
        },
      },
    }),
  });
}

/** A Bling client on the reseller's own saved connection, renewing and saving its tokens. */
export function resellerBlingClient(
  dependencies: ErpBlingDependencies & { blingCredentials: BlingAppCredentials },
  tenantId: string,
): BlingClient {
  const { database } = dependencies;
  return createBlingClient({
    http: { fetchImplementation: dependencies.fetchImplementation },
    limiter: dependencies.limiter,
    access: storedBlingAccess({
      accountKey: `reseller:${tenantId}`,
      credentials: dependencies.blingCredentials,
      cipher: dependencies.cipher,
      fetchImplementation: dependencies.fetchImplementation,
      store: {
        load: async () => findResellerErpConnection(database, { tenantId, provider: "bling" }),
        rotate: async (connectionId, previousRefreshTokenEnc, tokens) =>
          rotateResellerErpTokens(database, { connectionId, previousRefreshTokenEnc, tokens }),
        withRefreshLock: async (connectionId, refresh) =>
          withErpRefreshLock(
            dependencies.refreshLockDatabase,
            { kind: "reseller", connectionId },
            refresh,
          ),
        markExpired: async (connectionId, refreshTokenEnc, lastError) => {
          await recordResellerErpRefreshFailure(database, {
            connectionId,
            refreshTokenEnc,
            lastError,
            expired: true,
          });
        },
      },
    }),
  });
}
