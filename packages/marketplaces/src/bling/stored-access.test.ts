import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { describe, expect, it, vi } from "vitest";
import { storedBlingAccess, type BlingConnectionStore } from "./stored-access.ts";

const cipher = createTokenCipher(Buffer.alloc(32, 7).toString("base64"));
const credentials = { clientId: "id", clientSecret: "secret" };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

const noop = (): void => {};

/** One renewal at a time, as the database lock does across the web app and the worker. */
function serialLock(): BlingConnectionStore["withRefreshLock"] {
  let tail: Promise<void> = Promise.resolve();
  return async (_connectionId, refresh) => {
    const previous = tail;
    let release = noop;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await refresh();
    } finally {
      release();
    }
  };
}

function storeWith(status = "connected") {
  const saved = {
    id: "connection-1",
    status,
    accessTokenEnc: cipher.encrypt("access-old"),
    refreshTokenEnc: cipher.encrypt("refresh-old"),
    expiresAt: new Date(0),
  };
  const store: BlingConnectionStore = {
    load: async () => saved,
    rotate: vi.fn<BlingConnectionStore["rotate"]>(async () => true),
    markExpired: vi.fn<BlingConnectionStore["markExpired"]>(async () => {}),
    markPermissionMissing: vi.fn<NonNullable<BlingConnectionStore["markPermissionMissing"]>>(
      async () => {},
    ),
    withRefreshLock: serialLock(),
  };
  return { store, saved };
}

describe("storedBlingAccess", () => {
  it("decrypts the saved tokens", async () => {
    const { store } = storeWith();
    const access = storedBlingAccess({
      accountKey: "s1",
      credentials,
      cipher,
      store,
      fetchImplementation: vi.fn<typeof fetch>(),
    });

    const tokens = await access.currentTokens();

    expect(tokens.accessToken).toBe("access-old");
  });

  it("saves the refreshed tokens against the refresh token it used", async () => {
    const { store, saved } = storeWith();
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      json(200, {
        access_token: "a2",
        refresh_token: "r2",
        expires_in: 21600,
        token_type: "Bearer",
      }),
    );
    const access = storedBlingAccess({
      accountKey: "s1",
      credentials,
      cipher,
      store,
      fetchImplementation,
    });

    const tokens = await access.refresh();

    expect(tokens.accessToken).toBe("a2");
    const [connectionId, previous, encrypted] = vi.mocked(store.rotate).mock.calls[0] ?? [];
    expect([connectionId, previous]).toEqual(["connection-1", saved.refreshTokenEnc]);
    expect(cipher.decrypt(encrypted?.refreshTokenEnc ?? "")).toBe("r2");
  });

  it("marks the connection expired when Bling refuses the refresh token", async () => {
    const { store } = storeWith();
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      json(400, { error: { type: "invalid_grant", message: "x" } }),
    );
    const access = storedBlingAccess({
      accountKey: "s1",
      credentials,
      cipher,
      store,
      fetchImplementation,
    });

    await expect(access.refresh()).rejects.toThrow("Conecte o Bling de novo");
    expect(store.markExpired).toHaveBeenCalledTimes(1);
  });

  it("uses the tokens another refresh just saved instead of asking to reconnect", async () => {
    const { store, saved } = storeWith();
    const renewed = {
      ...saved,
      accessTokenEnc: cipher.encrypt("access-new"),
      refreshTokenEnc: cipher.encrypt("refresh-new"),
      expiresAt: new Date(Date.now() + 6 * 3600_000),
    };
    const loads = [saved, renewed];
    const racingStore: BlingConnectionStore = {
      ...store,
      load: async () => loads.shift() ?? renewed,
    };
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      json(400, { error: { type: "invalid_grant", message: "x" } }),
    );
    const access = storedBlingAccess({
      accountKey: "s1",
      credentials,
      cipher,
      store: racingStore,
      fetchImplementation,
    });

    const tokens = await access.refresh();

    expect(tokens.accessToken).toBe("access-new");
    expect(store.markExpired).not.toHaveBeenCalled();
  });

  it("asks to connect again when the connection is not connected", async () => {
    const { store } = storeWith("expired");
    const access = storedBlingAccess({
      accountKey: "s1",
      credentials,
      cipher,
      store,
      fetchImplementation: vi.fn<typeof fetch>(),
    });

    await expect(access.currentTokens()).rejects.toThrow("Conecte o Bling de novo");
  });

  it("flags the saved authorization whose tokens it handed out when a permission is missing", async () => {
    const { store, saved } = storeWith();
    const access = storedBlingAccess({
      accountKey: "s1",
      credentials,
      cipher,
      store,
      fetchImplementation: vi.fn<typeof fetch>(),
    });
    await access.currentTokens();

    await access.permissionMissing?.();

    expect(store.markPermissionMissing).toHaveBeenCalledWith("connection-1", saved.accessTokenEnc);
  });

  it("flags the refreshed authorization after a refresh", async () => {
    const { store } = storeWith();
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      json(200, {
        access_token: "a2",
        refresh_token: "r2",
        expires_in: 21600,
        token_type: "Bearer",
      }),
    );
    const access = storedBlingAccess({
      accountKey: "s1",
      credentials,
      cipher,
      store,
      fetchImplementation,
    });
    await access.refresh();

    await access.permissionMissing?.();

    const flag = store.markPermissionMissing;
    if (flag === undefined) {
      throw new Error("the test store tracks missing permissions");
    }
    const [, flaggedAccessTokenEnc] = vi.mocked(flag).mock.calls[0] ?? [];
    expect(cipher.decrypt(flaggedAccessTokenEnc ?? "")).toBe("a2");
  });

  it("offers no flag when the store does not track missing permissions", () => {
    const { store } = storeWith();
    const untracked: BlingConnectionStore = {
      load: store.load,
      rotate: store.rotate,
      markExpired: store.markExpired,
      withRefreshLock: store.withRefreshLock,
    };

    const access = storedBlingAccess({
      accountKey: "s1",
      credentials,
      cipher,
      store: untracked,
      fetchImplementation: vi.fn<typeof fetch>(),
    });

    expect(access.permissionMissing).toBeUndefined();
  });

  it("lets two renewals at once share one new pair instead of expiring the connection", async () => {
    let saved = {
      id: "connection-1",
      status: "connected",
      accessTokenEnc: cipher.encrypt("access-old"),
      refreshTokenEnc: cipher.encrypt("refresh-old"),
      expiresAt: new Date(0),
    };
    const store: BlingConnectionStore = {
      load: async () => saved,
      rotate: vi.fn<BlingConnectionStore["rotate"]>(async (_id, previous, tokens) => {
        if (previous !== saved.refreshTokenEnc) {
          return false;
        }
        saved = { ...saved, ...tokens };
        return true;
      }),
      markExpired: vi.fn<BlingConnectionStore["markExpired"]>(async () => {}),
      withRefreshLock: serialLock(),
    };
    // Bling: the first use of a refresh token issues a new pair, any later use is refused.
    const fetchImplementation = vi.fn<typeof fetch>(async () => {
      if (fetchImplementation.mock.calls.length === 1) {
        await new Promise((settle) => setTimeout(settle, 20));
        return json(200, {
          access_token: "a2",
          refresh_token: "r2",
          expires_in: 21600,
          token_type: "Bearer",
        });
      }
      return json(400, { error: { type: "invalid_grant", message: "x" } });
    });
    const access = () =>
      storedBlingAccess({ accountKey: "s1", credentials, cipher, store, fetchImplementation });

    const [first, second] = await Promise.all([access().refresh(), access().refresh()]);

    expect(first.accessToken).toBe("a2");
    expect(second.accessToken).toBe("a2");
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
    expect(store.markExpired).not.toHaveBeenCalled();
  });
});
