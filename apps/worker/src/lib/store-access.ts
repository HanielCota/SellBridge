import type { Database } from "@sellbridge/database";
import { markStoreAccessRefused, markStoreStatus } from "@sellbridge/database/repositories/stores";
import { logger } from "@sellbridge/shared/logger";
import { isMarketplaceAuthError, type StoreCredentials } from "@sellbridge/marketplaces";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";

/** Store connection fields needed to talk to the marketplace on its behalf. */
interface StoreTokenSource {
  readonly externalShopId: string;
  readonly accessTokenEnc: string | null;
}

/** Throws when the stored token cannot be decrypted (wrong key or corrupted value). */
export function decryptStoreCredentials(
  cipher: TokenCipher,
  store: StoreTokenSource & { readonly accessTokenEnc: string },
): StoreCredentials {
  return {
    externalShopId: store.externalShopId,
    accessToken: cipher.decrypt(store.accessTokenEnc),
  };
}

/** Credentials for a store connection, or null when it has no access token. */
export function resolveStoreCredentials(
  cipher: TokenCipher,
  store: StoreTokenSource,
): StoreCredentials | null {
  if (!store.accessTokenEnc) {
    return null;
  }
  return decryptStoreCredentials(cipher, { ...store, accessTokenEnc: store.accessTokenEnc });
}

/** Rate limits are per store: each connection has its own marketplace quota. */
export function storeRateKey(store: { readonly marketplace: string; readonly id: string }): string {
  return `${store.marketplace}:${store.id}`;
}

/**
 * What a refused call did to the store: nothing (not a credentials refusal, or another token was
 * saved since), a renewal on the next token refresh run, or the store expired.
 */
export type StoreAuthOutcome = "none" | "renewing" | "expired";

const RENEWING_MESSAGE =
  "O canal recusou a chave de acesso da loja. O SellBridge está renovando a conexão sozinho.";

/**
 * Handles a call the marketplace refused for its credentials. An access token is short-lived
 * (Shopee 4 h, Mercado Livre 6 h) and a late renewal makes it refused, so a store with a refresh
 * token is handed to the token refresh run, which expires it only if the renewal is refused too.
 * A store without one expires at once (the seller reconnects it). Only while the refused token
 * is still the saved one: a long run holding an old token must not touch a store reconnected or
 * renewed meanwhile.
 */
export async function handleStoreAuthError(
  database: Database,
  store: { id: string; accessTokenEnc: string | null },
  error: unknown,
  now: Date = new Date(),
): Promise<StoreAuthOutcome> {
  if (!isMarketplaceAuthError(error)) {
    return "none";
  }
  if (store.accessTokenEnc !== null) {
    const renewing = await markStoreAccessRefused(database, {
      storeConnectionId: store.id,
      accessTokenEnc: store.accessTokenEnc,
      lastError: RENEWING_MESSAGE,
      now,
    });
    if (renewing) {
      logger.warn("store.access_refused_renewing", { storeConnectionId: store.id });
      return "renewing";
    }
  }
  const expired = await markStoreStatus(database, {
    storeConnectionId: store.id,
    status: "expired",
    lastError: error.userMessage,
    ...(store.accessTokenEnc === null ? {} : { accessTokenEnc: store.accessTokenEnc }),
  });
  return expired ? "expired" : "none";
}
