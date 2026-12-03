import { conflictError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { isMarketplaceAuthError } from "../errors.ts";
import type { FetchLike } from "../http.ts";
import type { BlingAccountAccess } from "./client.ts";
import { refreshBlingTokens, type BlingAppCredentials, type BlingTokens } from "./oauth.ts";

export const BLING_RECONNECT_MESSAGE = "Conecte o Bling de novo para continuar.";

/** The saved connection as the access needs it (encrypted tokens). */
export interface StoredBlingConnection {
  readonly id: string;
  readonly status: string;
  readonly accessTokenEnc: string | null;
  readonly refreshTokenEnc: string | null;
  readonly expiresAt: Date | null;
}

export interface EncryptedTokens {
  accessTokenEnc: string;
  refreshTokenEnc: string;
  expiresAt: Date;
}

/** Where the tokens live; the web app and the worker pass their own database calls. */
export interface BlingConnectionStore {
  readonly load: () => Promise<StoredBlingConnection | null>;
  /** Saves only while `previousRefreshTokenEnc` is still the saved one. */
  readonly rotate: (
    connectionId: string,
    previousRefreshTokenEnc: string,
    tokens: EncryptedTokens,
  ) => Promise<boolean>;
  readonly markExpired: (
    connectionId: string,
    refreshTokenEnc: string,
    lastError: string,
  ) => Promise<void>;
  /**
   * Flags that the authorization lacks a permission, only while `accessTokenEnc` is still the
   * saved one: a reconnection in between brought a new authorization. Stores that do not track
   * it leave it out.
   */
  readonly markPermissionMissing?: (connectionId: string, accessTokenEnc: string) => Promise<void>;
  /**
   * Runs one renewal of this connection at a time, across the web app and the worker: Bling
   * invalidates a refresh token as soon as it issues the next pair.
   */
  readonly withRefreshLock: <Result>(
    connectionId: string,
    refresh: () => Promise<Result>,
  ) => Promise<Result>;
}

interface UsableConnection {
  readonly id: string;
  readonly accessTokenEnc: string;
  readonly refreshTokenEnc: string;
  readonly expiresAt: Date;
}

async function usableConnection(store: BlingConnectionStore): Promise<UsableConnection> {
  const connection = await store.load();
  if (
    connection?.status !== "connected" ||
    connection.accessTokenEnc === null ||
    connection.refreshTokenEnc === null
  ) {
    throw conflictError(BLING_RECONNECT_MESSAGE);
  }
  return {
    id: connection.id,
    accessTokenEnc: connection.accessTokenEnc,
    refreshTokenEnc: connection.refreshTokenEnc,
    expiresAt: connection.expiresAt ?? new Date(0),
  };
}

function decrypt(cipher: TokenCipher, connection: UsableConnection): BlingTokens {
  return {
    accessToken: cipher.decrypt(connection.accessTokenEnc),
    refreshToken: cipher.decrypt(connection.refreshTokenEnc),
    expiresAt: connection.expiresAt,
  };
}

/**
 * The tokens another refresh saved after `used` was read (the web app and the worker refresh the
 * same account), or null when the saved refresh token is still the one that was refused.
 */
async function tokensRenewedSince(
  store: BlingConnectionStore,
  cipher: TokenCipher,
  used: UsableConnection,
): Promise<BlingTokens | null> {
  const latest = await usableConnection(store);
  if (latest.refreshTokenEnc === used.refreshTokenEnc) {
    return null;
  }
  return decrypt(cipher, latest);
}

function encrypt(cipher: TokenCipher, tokens: BlingTokens): EncryptedTokens {
  return {
    accessTokenEnc: cipher.encrypt(tokens.accessToken),
    refreshTokenEnc: cipher.encrypt(tokens.refreshToken),
    expiresAt: tokens.expiresAt,
  };
}

interface StoredBlingAccessInput {
  accountKey: string;
  credentials: BlingAppCredentials;
  cipher: TokenCipher;
  store: BlingConnectionStore;
  fetchImplementation: FetchLike;
}

interface Renewal {
  readonly tokens: BlingTokens;
  /** The access token this renewal saved, or null when it uses the pair another one saved. */
  readonly savedAccessTokenEnc: string | null;
}

/** Renews with the connection's refresh token; a refused one expires the connection. */
async function renewWith(
  input: StoredBlingAccessInput,
  connection: UsableConnection,
): Promise<Renewal> {
  const { cipher, store } = input;
  try {
    const tokens = await refreshBlingTokens(
      { fetchImplementation: input.fetchImplementation, credentials: input.credentials },
      cipher.decrypt(connection.refreshTokenEnc),
    );
    const encrypted = encrypt(cipher, tokens);
    await store.rotate(connection.id, connection.refreshTokenEnc, encrypted);
    return { tokens, savedAccessTokenEnc: encrypted.accessTokenEnc };
  } catch (error) {
    if (!isMarketplaceAuthError(error)) {
      throw error;
    }
    const renewed = await tokensRenewedSince(store, cipher, connection);
    if (renewed !== null) {
      return { tokens: renewed, savedAccessTokenEnc: null };
    }
    await store.markExpired(connection.id, connection.refreshTokenEnc, BLING_RECONNECT_MESSAGE);
    logger.warn("bling.connection_expired", { accountKey: input.accountKey });
    throw conflictError(BLING_RECONNECT_MESSAGE);
  }
}

/**
 * Tokens of a supplier's saved Bling connection: decrypted on read, refreshed and saved on demand.
 * A refused refresh token marks the connection expired; the supplier connects again.
 */
export function storedBlingAccess(input: StoredBlingAccessInput): BlingAccountAccess {
  const { cipher, store } = input;
  // The saved access token behind the tokens last handed out, so a refusal flags that grant only.
  let lastHandedOut: { connectionId: string; accessTokenEnc: string } | null = null;
  const markPermissionMissing = store.markPermissionMissing;
  return {
    accountKey: input.accountKey,
    async currentTokens() {
      const connection = await usableConnection(store);
      lastHandedOut = { connectionId: connection.id, accessTokenEnc: connection.accessTokenEnc };
      return decrypt(cipher, connection);
    },
    ...(markPermissionMissing === undefined
      ? {}
      : {
          async permissionMissing() {
            if (lastHandedOut === null) {
              return;
            }
            await markPermissionMissing(lastHandedOut.connectionId, lastHandedOut.accessTokenEnc);
            logger.warn("bling.permission_missing", { accountKey: input.accountKey });
          },
        }),
    async refresh() {
      const used = await usableConnection(store);
      return store.withRefreshLock(used.id, async () => {
        // Another renewal finished while this one waited: its pair is the one to use.
        const renewed = await tokensRenewedSince(store, cipher, used);
        if (renewed !== null) {
          return renewed;
        }
        const renewal = await renewWith(input, used);
        if (renewal.savedAccessTokenEnc !== null) {
          lastHandedOut = { connectionId: used.id, accessTokenEnc: renewal.savedAccessTokenEnc };
        }
        return renewal.tokens;
      });
    },
  };
}
