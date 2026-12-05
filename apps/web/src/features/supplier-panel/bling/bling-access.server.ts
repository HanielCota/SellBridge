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
import {
  createBlingClient,
  createBlingRateLimiter,
  storedBlingAccess,
  type BlingAppCredentials,
  type BlingClient,
  type BlingTokens,
} from "@sellbridge/marketplaces/bling";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { erpRefreshLockDatabase } from "@/lib/server/erp-refresh-lock-database";
import { tokenCipher } from "@/lib/server/marketplaces";
import { sharedRateSlots } from "@/lib/server/queues";
import { blingCredentialsFrom } from "./bling-connection";

/** The account's 3 requests per second are shared with the worker through Redis. */
const limiter = createBlingRateLimiter({ sharedSlots: sharedRateSlots("bling") });

export function blingCredentials(): BlingAppCredentials | null {
  return blingCredentialsFrom(environment);
}

/**
 * The CNPJ Bling holds for the account behind tokens just traded for a consent code, read before
 * they are saved; null when the account has none.
 */
export async function freshBlingAccountCnpj(
  accountKey: string,
  tokens: BlingTokens,
): Promise<string | null> {
  const client = createBlingClient({
    http: { fetchImplementation: fetch },
    limiter,
    access: {
      accountKey,
      currentTokens: async () => tokens,
      refresh: async () => {
        throw new Error("Tokens just traded for a Bling consent code need no refresh");
      },
    },
  });
  return client.getCompanyCnpj();
}

/** A Bling client acting on the supplier's connected account. */
export function supplierBlingClient(
  supplierId: string,
  credentials: BlingAppCredentials,
): BlingClient {
  return createBlingClient({
    http: { fetchImplementation: fetch },
    limiter,
    access: storedBlingAccess({
      accountKey: supplierId,
      credentials,
      cipher: tokenCipher,
      fetchImplementation: fetch,
      store: {
        load: async () => findErpConnection(database, { supplierId, provider: "bling" }),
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
          withErpRefreshLock(erpRefreshLockDatabase(), { kind: "supplier", connectionId }, refresh),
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

/** A Bling client acting on the reseller's own connected account (its sale notes). */
export function resellerBlingClient(
  tenantId: string,
  credentials: BlingAppCredentials,
): BlingClient {
  return createBlingClient({
    http: { fetchImplementation: fetch },
    limiter,
    access: storedBlingAccess({
      accountKey: `reseller:${tenantId}`,
      credentials,
      cipher: tokenCipher,
      fetchImplementation: fetch,
      store: {
        load: async () => findResellerErpConnection(database, { tenantId, provider: "bling" }),
        rotate: async (connectionId, previousRefreshTokenEnc, tokens) =>
          rotateResellerErpTokens(database, { connectionId, previousRefreshTokenEnc, tokens }),
        withRefreshLock: async (connectionId, refresh) =>
          withErpRefreshLock(erpRefreshLockDatabase(), { kind: "reseller", connectionId }, refresh),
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
