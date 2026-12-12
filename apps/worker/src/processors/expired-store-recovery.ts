import type { Database } from "@sellbridge/database";
import {
  findRenewableExpiredStores,
  type RenewableExpiredStore,
  reviveExpiredStore,
} from "@sellbridge/database/repositories";
import {
  type ConnectorRegistry,
  isMarketplaceAuthError,
  type OAuthTokens,
} from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import type { StoreOrderCatchUpJob } from "@sellbridge/shared/queues";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";

/**
 * Runs once (a fixed job id kept in the queue): before the renewal-first rule, a store whose
 * access token was refused expired at once, even when its refresh token still worked.
 */
export const EXPIRED_STORE_RECOVERY_JOB = "recover-expired-stores-2026-12";

/** The same window a reconnection reads its missed sales from (`orderCatchUpSince` on the web). */
const ORDER_CATCH_UP_WINDOW_IN_MS = 30 * 24 * 60 * 60 * 1000;

export interface ExpiredStoreRecoveryDependencies {
  database: Database;
  connectors: ConnectorRegistry<"refreshTokens">;
  cipher: TokenCipher;
  requestCatchUp: (job: StoreOrderCatchUpJob) => Promise<void>;
  now?: () => Date;
}

export interface ExpiredStoreRecoverySummary {
  recovered: number;
  /** The marketplace refused the refresh token too: the store stays expired, nothing is sent. */
  refused: number;
  failed: number;
}

type RecoveryOutcome = keyof ExpiredStoreRecoverySummary;

function catchUpSince(store: RenewableExpiredStore, now: Date): string {
  const windowStart = now.getTime() - ORDER_CATCH_UP_WINDOW_IN_MS;
  return new Date(Math.max(store.connectedAt.getTime(), windowStart)).toISOString();
}

async function saveRevived(
  dependencies: ExpiredStoreRecoveryDependencies,
  store: RenewableExpiredStore,
  tokens: OAuthTokens,
): Promise<boolean> {
  const { cipher } = dependencies;
  return reviveExpiredStore(dependencies.database, {
    storeConnectionId: store.id,
    previousRefreshTokenEnc: store.refreshTokenEnc,
    tokens: {
      accessTokenEnc: cipher.encrypt(tokens.accessToken),
      refreshTokenEnc:
        tokens.refreshToken === null ? store.refreshTokenEnc : cipher.encrypt(tokens.refreshToken),
      expiresAt: tokens.expiresAt,
    },
  });
}

async function requestMissedSales(
  dependencies: ExpiredStoreRecoveryDependencies,
  store: RenewableExpiredStore,
): Promise<void> {
  const now = dependencies.now?.() ?? new Date();
  const since = catchUpSince(store, now);
  try {
    await dependencies.requestCatchUp({ storeConnectionId: store.id, since });
  } catch (error) {
    // The store is connected again; the 15-minute order check still reads its last two days.
    logger.error("store.recovery_catch_up_not_queued", {
      storeConnectionId: store.id,
      since,
      error,
    });
  }
}

async function recoverOne(
  dependencies: ExpiredStoreRecoveryDependencies,
  store: RenewableExpiredStore,
): Promise<RecoveryOutcome> {
  try {
    const refreshToken = dependencies.cipher.decrypt(store.refreshTokenEnc);
    const tokens = await dependencies.connectors[store.marketplace].refreshTokens(refreshToken, {
      externalShopId: store.externalShopId,
    });
    if (!(await saveRevived(dependencies, store, tokens))) {
      logger.info("store.recovery_superseded", { storeConnectionId: store.id });
      return "failed";
    }
    await requestMissedSales(dependencies, store);
    logger.info("store.recovered", { storeConnectionId: store.id, marketplace: store.marketplace });
    return "recovered";
  } catch (error) {
    if (isMarketplaceAuthError(error)) {
      return "refused";
    }
    logger.warn("store.recovery_failed", { storeConnectionId: store.id, error });
    return "failed";
  }
}

/**
 * Tries once to bring back every expired store that still holds a refresh token. A store the
 * marketplace refuses stays as it was, without a new notice to the seller.
 */
export async function recoverExpiredStores(
  dependencies: ExpiredStoreRecoveryDependencies,
): Promise<ExpiredStoreRecoverySummary> {
  const stores = await findRenewableExpiredStores(dependencies.database);
  const summary: ExpiredStoreRecoverySummary = { recovered: 0, refused: 0, failed: 0 };
  for (const store of stores) {
    const outcome = await recoverOne(dependencies, store);
    summary[outcome] += 1;
  }
  logger.info("store.recovery_run", { ...summary, candidates: stores.length });
  return summary;
}
