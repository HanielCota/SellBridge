import { marketplaceError } from "@sellbridge/marketplaces";
import { conflictError, unauthorizedError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireSellerRequest:
    vi.fn<
      (
        request: Request,
      ) => Promise<{ tenantId: string; userId: string; impersonatedBy: string | null }>
    >(),
  findLiveSession: vi.fn<() => Promise<{ user: { id: string } } | null>>(),
  findOAuthStateProfile: vi.fn<() => Promise<string | null>>(),
  createOAuthState: vi.fn<(database: unknown, input: unknown) => Promise<void>>(),
  consumeOAuthState: vi.fn<(database: unknown, input: unknown) => Promise<unknown>>(),
  upsertStoreConnection: vi.fn<(database: unknown, input: unknown) => Promise<unknown>>(),
  exchangeCode: vi.fn<(input: unknown) => Promise<unknown>>(),
  isUserEmailVerified: vi.fn<(database: unknown, userId: string) => Promise<boolean>>(),
  hasLiveStoreConnection: vi.fn<(database: unknown, input: unknown) => Promise<boolean>>(),
  findStoreAwaitingReconnection:
    vi.fn<(...args: unknown[]) => Promise<{ id: string; connectedAt: Date } | null>>(),
  enqueueStoreOrderCatchUp: vi.fn<(job: unknown) => Promise<void>>(),
  findNewStoreBlock: vi.fn<(tenantId: string) => Promise<unknown>>(),
  checkBuyerAddressAfterConnect: vi.fn<(store: unknown, credentials: unknown) => Promise<void>>(),
  checkPickupAddressAfterChange: vi.fn<(storeId: string, tenantId: string) => Promise<void>>(),
  recordAdminEvent: vi.fn<(database: unknown, input: unknown) => Promise<void>>(),
}));

vi.mock("@/lib/server/tenant-session", () => ({
  findLiveSession: mocks.findLiveSession,
  requireSellerRequest: mocks.requireSellerRequest,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({
  environment: {
    APP_URL: "https://sellbridge.test",
    BETTER_AUTH_TRUSTED_ORIGINS: ["http://127.0.0.1:4850"],
  },
}));
vi.mock("@/lib/server/marketplaces", () => ({
  connectors: {
    mercado_livre: { exchangeCode: mocks.exchangeCode, isConfigured: () => true },
    shopee: { exchangeCode: mocks.exchangeCode, isConfigured: () => true },
  },
  oauthCallbackUrl: (marketplace: string) =>
    `https://sellbridge.test/api/oauth/${marketplace}/callback`,
  oauthAuthorizationUrl: (_marketplace: string, request: { state: string }) =>
    `https://auth.mercadolivre.com.br/authorization?state=${request.state}`,
  tokenCipher: { encrypt: (value: string) => `enc:${value}` },
}));
vi.mock("@/features/billing/billing-config.server", () => ({ billingRules: () => null }));
vi.mock("@/features/billing/billing.server", () => ({
  findNewStoreBlock: mocks.findNewStoreBlock,
}));
vi.mock("@sellbridge/database/repositories", () => ({
  assertActiveSupplier: vi.fn<() => Promise<void>>(),
  consumeOAuthState: mocks.consumeOAuthState,
  findOAuthStateProfile: mocks.findOAuthStateProfile,
  createOAuthState: mocks.createOAuthState,
  upsertStoreConnection: mocks.upsertStoreConnection,
  isUserEmailVerified: mocks.isUserEmailVerified,
  hasLiveStoreConnection: mocks.hasLiveStoreConnection,
  findStoreAwaitingReconnection: mocks.findStoreAwaitingReconnection,
  recordAdminEvent: mocks.recordAdminEvent,
}));
vi.mock("./buyer-address.server", () => ({
  checkBuyerAddressAfterConnect: mocks.checkBuyerAddressAfterConnect,
}));
vi.mock("./pickup-address.server", () => ({
  checkPickupAddressAfterChange: mocks.checkPickupAddressAfterChange,
}));
vi.mock("@/lib/server/queues", () => ({
  enqueueStoreOrderCatchUp: mocks.enqueueStoreOrderCatchUp,
}));

const { handleOAuthCallback, handleOAuthStart, orderCatchUpSince } = await import("./oauth.server");

const SHOP = { externalShopId: "ml-123", shopName: "Loja do Vendedor" };

function callbackRequest(): Request {
  return new Request(
    "https://sellbridge.test/api/oauth/mercado_livre/callback?code=abc&state=state-1",
  );
}

async function redirectedTo(): Promise<URL> {
  const response = await handleOAuthCallback(callbackRequest(), "mercado_livre");
  expect(response.status).toBe(302);
  return new URL(response.headers.get("location") ?? "");
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findLiveSession.mockResolvedValue({ user: { id: "user-b" } });
  mocks.findOAuthStateProfile.mockResolvedValue(null);
  mocks.requireSellerRequest.mockResolvedValue({
    tenantId: "tenant-b",
    userId: "user-b",
    impersonatedBy: null,
  });
  mocks.consumeOAuthState.mockResolvedValue({ codeVerifier: null, supplierId: "supplier-1" });
  mocks.isUserEmailVerified.mockResolvedValue(true);
  mocks.hasLiveStoreConnection.mockResolvedValue(false);
  mocks.findStoreAwaitingReconnection.mockResolvedValue(null);
  mocks.enqueueStoreOrderCatchUp.mockResolvedValue(undefined);
  mocks.findNewStoreBlock.mockResolvedValue(null);
  mocks.recordAdminEvent.mockResolvedValue(undefined);
  mocks.exchangeCode.mockResolvedValue({
    tokens: { accessToken: "access", refreshToken: "refresh", expiresAt: null },
    shop: SHOP,
  });
});

describe("OAuth callback", () => {
  it("checks the new store's purchase and pickup addresses", async () => {
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1", marketplace: "mercado_livre" });

    const location = await redirectedTo();

    expect(location.searchParams.get("conectada")).toBe("store-1");
    expect(mocks.checkBuyerAddressAfterConnect).toHaveBeenCalledWith(
      { id: "store-1", marketplace: "mercado_livre" },
      { externalShopId: "ml-123", accessToken: "access" },
    );
    expect(mocks.checkPickupAddressAfterChange).toHaveBeenCalledWith("store-1", "tenant-b");
  });

  it("hands Shopee's shop_id to the code exchange, which needs it", async () => {
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1" });
    const request = new Request(
      "https://sellbridge.test/api/oauth/shopee/callback?state=state-1&code=abc&shop_id=727720655",
    );

    const response = await handleOAuthCallback(request, "shopee");

    expect(response.status).toBe(302);
    expect(mocks.exchangeCode).toHaveBeenCalledWith(
      expect.objectContaining({ code: "abc", externalShopId: "727720655" }),
    );
  });

  it("recovers the transaction profile and returns to it after a callback without a profile parameter", async () => {
    mocks.findOAuthStateProfile.mockResolvedValue("second-profile");
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1" });
    const location = await redirectedTo();
    expect(location.searchParams.get("perfil")).toBe("second-profile");
    const request = mocks.requireSellerRequest.mock.calls.at(-1)?.[0];
    expect(request).toBeInstanceOf(Request);
    expect(new URL(request?.url ?? "https://missing.example").searchParams.get("perfil")).toBe(
      "second-profile",
    );
    expect(mocks.findOAuthStateProfile).toHaveBeenCalledWith(
      {},
      {
        state: "state-1",
        marketplace: "mercado_livre",
        userId: "user-b",
      },
    );
  });

  it("saves the shop under the organization of the session, never another", async () => {
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1" });
    const location = await redirectedTo();
    expect(location.pathname).toBe("/lojas");
    expect(location.searchParams.get("conectada")).toBe("store-1");
    expect(mocks.consumeOAuthState).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ tenantId: "tenant-b", marketplace: "mercado_livre" }),
    );
    expect(mocks.upsertStoreConnection).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        tenantId: "tenant-b",
        externalShopId: "ml-123",
        supplierId: "supplier-1",
      }),
    );
  });

  it("sends the reseller back with a clear message when the shop belongs to another account", async () => {
    mocks.upsertStoreConnection.mockRejectedValue(
      conflictError("Esta loja já está conectada em outra conta do SellBridge."),
    );
    const location = await redirectedTo();
    expect(location.pathname).toBe("/lojas");
    expect(location.searchParams.get("erro")).toBe("shop_in_use");
    expect(location.searchParams.has("conectada")).toBe(false);
  });

  it("treats a refusal that also carries code=null as cancelled, never as a code", async () => {
    const refused = new Request(
      "https://sellbridge.test/api/oauth/mercado_livre/callback?code=null&error=auth_denied&state=state-1",
    );

    const response = await handleOAuthCallback(refused, "mercado_livre");

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("erro")).toBe("cancelled");
    expect(mocks.consumeOAuthState).not.toHaveBeenCalled();
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
  });

  it("refuses a state issued to another organization without touching the marketplace", async () => {
    mocks.consumeOAuthState.mockResolvedValue(null);
    const location = await redirectedTo();
    expect(location.searchParams.get("erro")).toBe("expired");
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
    expect(mocks.upsertStoreConnection).not.toHaveBeenCalled();
  });
});

// During a support visit the team connects or reconnects the customer's store (an expired
// Shopee one, say), and the timeline keeps the admin's name on it.
describe("connecting a store while an admin uses the customer's account", () => {
  beforeEach(() => {
    mocks.requireSellerRequest.mockResolvedValue({
      tenantId: "tenant-b",
      userId: "user-b",
      impersonatedBy: "admin-1",
    });
  });

  it("sends the admin on to the marketplace consent page", async () => {
    const location = await startedAt(
      "https://sellbridge.test/api/oauth/mercado_livre/start?reconectar=1",
    );

    expect(location.origin).toBe("https://auth.mercadolivre.com.br");
    expect(mocks.createOAuthState).toHaveBeenCalledOnce();
  });

  it("saves the store that comes back and records it under the admin's name", async () => {
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1", marketplace: "mercado_livre" });

    const location = await redirectedTo();

    expect(location.searchParams.get("conectada")).toBe("store-1");
    expect(mocks.recordAdminEvent).toHaveBeenCalledWith(
      {},
      {
        adminId: "admin-1",
        userId: "user-b",
        action: "acted_as_customer",
        details: { action: "stores.connect" },
      },
    );
  });

  it("saves nothing when the admin's name cannot be recorded", async () => {
    mocks.recordAdminEvent.mockRejectedValue(new Error("timeline unavailable"));

    const location = await redirectedTo();

    expect(location.searchParams.get("erro")).toBe("failed");
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
    expect(mocks.upsertStoreConnection).not.toHaveBeenCalled();
  });
});

async function startedAt(url: string): Promise<URL> {
  const response = await handleOAuthStart(new Request(url), "mercado_livre");
  return new URL(response.headers.get("location") ?? "");
}

// Without a plan the marketplace consent would end refused on the way back (26.b).
describe("plan before a new store", () => {
  it("asks an account without a plan to choose one before the consent page", async () => {
    mocks.findNewStoreBlock.mockResolvedValue({ kind: "choose_plan" });

    const location = await startedAt("https://sellbridge.test/api/oauth/mercado_livre/start");

    expect(location.pathname).toBe("/lojas");
    expect(location.searchParams.get("erro")).toBe("plan_required");
    expect(mocks.createOAuthState).not.toHaveBeenCalled();
  });

  it("asks a full plan for a bigger one before the consent page", async () => {
    mocks.findNewStoreBlock.mockResolvedValue({ kind: "plan_full", planName: "Start" });

    const location = await startedAt("https://sellbridge.test/api/oauth/mercado_livre/start");

    expect(location.searchParams.get("erro")).toBe("plan_limit");
    expect(mocks.createOAuthState).not.toHaveBeenCalled();
  });

  it("lets a store already connected reconnect without a free slot", async () => {
    mocks.findNewStoreBlock.mockResolvedValue({ kind: "choose_plan" });

    const location = await startedAt(
      "https://sellbridge.test/api/oauth/mercado_livre/start?reconectar=1",
    );

    expect(mocks.findNewStoreBlock).not.toHaveBeenCalled();
    expect(location.searchParams.get("erro")).toBeNull();
    expect(mocks.createOAuthState).toHaveBeenCalledOnce();
  });
});

// The store is connected first and its supplier chosen after, on the stores page (07/12/2026).
describe("supplier of a new store", () => {
  it("connects the store without a supplier when the stores page carried none", async () => {
    await startedAt("https://sellbridge.test/api/oauth/mercado_livre/start");

    expect(mocks.createOAuthState).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ supplierId: null }),
    );
  });
});

describe("redirects on a trusted host other than APP_URL", () => {
  it("keeps the person on the host their session cookie belongs to", async () => {
    mocks.findNewStoreBlock.mockResolvedValue({ kind: "choose_plan" });
    const response = await handleOAuthStart(
      new Request("http://127.0.0.1:4850/api/oauth/mercado_livre/start"),
      "mercado_livre",
    );
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin).toBe("http://127.0.0.1:4850");
    expect(location.pathname).toBe("/lojas");
  });

  it("never follows a host that is not trusted", async () => {
    mocks.requireSellerRequest.mockRejectedValue(unauthorizedError());
    const response = await handleOAuthStart(
      new Request("http://evil.example/api/oauth/mercado_livre/start"),
      "mercado_livre",
    );
    expect(new URL(response.headers.get("location") ?? "").origin).toBe("https://sellbridge.test");
  });
});

describe("a marketplace refusing the connection", () => {
  it("asks the reseller to finish Shopee seller registration when Shopee answers error_kyc_auth", async () => {
    mocks.exchangeCode.mockRejectedValue(
      marketplaceError("complete the Seller Registration on Shopee Seller Center first", {
        retryable: false,
        status: 403,
        causes: ["error_kyc_auth"],
      }),
    );

    const location = await redirectedTo();

    expect(location.searchParams.get("erro")).toBe("seller_registration");
  });

  it("recognizes the common-prefixed Shopee seller registration refusal", async () => {
    mocks.exchangeCode.mockRejectedValue(
      marketplaceError("refused", {
        retryable: false,
        status: 403,
        causes: ["common.error_kyc_auth"],
      }),
    );

    const location = await redirectedTo();

    expect(location.searchParams.get("erro")).toBe("seller_registration");
  });

  it("keeps the generic refusal message for other marketplace errors", async () => {
    mocks.exchangeCode.mockRejectedValue(
      marketplaceError("refused", { retryable: false, status: 403, causes: ["error_param"] }),
    );

    const location = await redirectedTo();

    expect(location.searchParams.get("erro")).toBe("marketplace");
  });
});

// Item 26.b (L1): a store is only connected by someone whose e-mail is confirmed.
describe("verified e-mail before a new store", () => {
  it("refuses a new shop while the e-mail is not confirmed, without saving it", async () => {
    mocks.isUserEmailVerified.mockResolvedValue(false);
    const location = await redirectedTo();
    expect(location.pathname).toBe("/lojas");
    expect(location.searchParams.get("erro")).toBe("email_not_verified");
    expect(mocks.isUserEmailVerified).toHaveBeenCalledWith({}, "user-b");
    expect(mocks.upsertStoreConnection).not.toHaveBeenCalled();
  });

  it("still reconnects a shop the account already has", async () => {
    mocks.isUserEmailVerified.mockResolvedValue(false);
    mocks.hasLiveStoreConnection.mockResolvedValue(true);
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1" });
    const location = await redirectedTo();
    expect(location.searchParams.get("conectada")).toBe("store-1");
    expect(mocks.hasLiveStoreConnection).toHaveBeenCalledWith(
      {},
      { tenantId: "tenant-b", marketplace: "mercado_livre", externalShopId: SHOP.externalShopId },
    );
  });
});

it("refuses the retired mock callback without exchanging a code", async () => {
  const response = await handleOAuthCallback(callbackRequest(), "mock");
  expect(new URL(response.headers.get("location") ?? "").searchParams.get("erro")).toBe(
    "unknown_marketplace",
  );
  expect(mocks.exchangeCode).not.toHaveBeenCalled();
});

// Regression (security audit, 26/10/2026): notifications about a store without access waited for
// the reconnection unprocessed, so forged ones piled up for good; they are now closed on arrival
// and the reconnection reads the store's sales from the marketplace instead.
describe("reconnecting a store that lost its access", () => {
  const NOW = new Date("2026-10-26T12:00:00Z");
  const THREE_DAYS_IN_MS = 3 * 24 * 60 * 60 * 1000;

  beforeEach(() => {
    // Only Date is faked: the callback reads the current time to pick where the reading starts.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks the worker to read its sales since it was first connected, within a month", async () => {
    const firstConnectedAt = new Date(NOW.getTime() - THREE_DAYS_IN_MS);
    mocks.findStoreAwaitingReconnection.mockResolvedValue({
      id: "store-1",
      connectedAt: firstConnectedAt,
    });
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1" });

    const location = await redirectedTo();

    expect(location.searchParams.get("conectada")).toBe("store-1");
    expect(mocks.enqueueStoreOrderCatchUp).toHaveBeenCalledWith({
      storeConnectionId: "store-1",
      since: firstConnectedAt.toISOString(),
    });
  });

  it("reads nothing for a shop connected for the first time", async () => {
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1" });

    await redirectedTo();

    expect(mocks.enqueueStoreOrderCatchUp).not.toHaveBeenCalled();
  });

  it("reconnects a Shopee shop and queues order import", async () => {
    mocks.findStoreAwaitingReconnection.mockResolvedValue({
      id: "store-1",
      connectedAt: NOW,
    });
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1", marketplace: "shopee" });
    const request = new Request(
      "https://sellbridge.test/api/oauth/shopee/callback?state=state-1&code=abc&shop_id=727720655",
    );

    const response = await handleOAuthCallback(request, "shopee");

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("conectada")).toBe("store-1");
    expect(mocks.enqueueStoreOrderCatchUp).toHaveBeenCalledWith({
      storeConnectionId: "store-1",
      since: NOW.toISOString(),
    });
  });

  it("keeps the store connected when the request to read its sales fails", async () => {
    mocks.findStoreAwaitingReconnection.mockResolvedValue({
      id: "store-1",
      connectedAt: NOW,
    });
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1" });
    mocks.enqueueStoreOrderCatchUp.mockRejectedValue(new Error("Redis fora do ar"));

    const location = await redirectedTo();

    expect(location.searchParams.get("conectada")).toBe("store-1");
  });

  it("never reads further back than a month", () => {
    const longAgo = new Date("2025-01-01T00:00:00Z");

    const since = orderCatchUpSince(longAgo, NOW);

    expect(since).toEqual(new Date("2026-09-26T12:00:00Z"));
  });

  it("never reads before the store's first connection", () => {
    const lastWeek = new Date("2026-10-19T12:00:00Z");

    const since = orderCatchUpSince(lastWeek, NOW);

    expect(since).toEqual(lastWeek);
  });
});

function spyOnWarnings() {
  return vi.spyOn(logger, "warn").mockImplementation(() => undefined);
}

describe("logs of a connection that does not finish", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs a full plan refused before the consent page", async () => {
    const warn = spyOnWarnings();
    mocks.findNewStoreBlock.mockResolvedValue({ kind: "plan_full", planName: "Start" });

    await startedAt("https://sellbridge.test/api/oauth/mercado_livre/start");

    expect(warn).toHaveBeenCalledWith("store.connect_refused", {
      step: "start",
      marketplace: "mercado_livre",
      tenantId: "tenant-b",
      reason: "plan_limit",
    });
  });

  it("logs the marketplace's own code when the seller cancels, never the state", async () => {
    const warn = spyOnWarnings();
    const refused = new Request(
      "https://sellbridge.test/api/oauth/shopee/callback?error=access_denied&state=secret-state",
    );

    await handleOAuthCallback(refused, "shopee");

    expect(warn).toHaveBeenCalledWith("store.connect_refused", {
      step: "callback",
      marketplace: "shopee",
      tenantId: "tenant-b",
      reason: "cancelled",
      marketplaceError: "access_denied",
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret-state");
  });

  it("logs only the parameter names of a callback it cannot read", async () => {
    const warn = spyOnWarnings();
    const unreadable = new Request(
      "https://sellbridge.test/api/oauth/shopee/callback?main_account_id=99&state=secret-state",
    );

    await handleOAuthCallback(unreadable, "shopee");

    expect(warn).toHaveBeenCalledWith(
      "store.connect_refused",
      expect.objectContaining({ reason: "invalid_response", parameters: "main_account_id,state" }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret-state");
  });

  it("logs a state it does not know as expired", async () => {
    const warn = spyOnWarnings();
    mocks.consumeOAuthState.mockResolvedValue(null);

    await redirectedTo();

    expect(warn).toHaveBeenCalledWith(
      "store.connect_refused",
      expect.objectContaining({ step: "callback", reason: "expired" }),
    );
  });

  it("sends a support visit past its hour to the login without reading the connection's profile", async () => {
    mocks.findLiveSession.mockResolvedValue(null);
    mocks.requireSellerRequest.mockRejectedValue(unauthorizedError());

    const location = await redirectedTo();

    expect(location.pathname).toBe("/login");
    expect(mocks.findOAuthStateProfile).not.toHaveBeenCalled();
    expect(mocks.upsertStoreConnection).not.toHaveBeenCalled();
  });

  it("logs a return from the marketplace without a session", async () => {
    const warn = spyOnWarnings();
    mocks.requireSellerRequest.mockRejectedValue(unauthorizedError());

    await redirectedTo();

    expect(warn).toHaveBeenCalledWith("store.connect_needs_login", {
      step: "callback",
      marketplace: "mercado_livre",
    });
  });

  it("logs a refused code exchange with its reason, without the code, tokens or shop name", async () => {
    const warn = spyOnWarnings();
    mocks.exchangeCode.mockRejectedValue(
      marketplaceError("A Shopee recusou", { retryable: false }),
    );

    await redirectedTo();

    expect(warn).toHaveBeenCalledWith(
      "store.connect_failed",
      expect.objectContaining({ reason: "marketplace", parameters: "code,state" }),
    );
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain("abc");
    expect(logged).not.toContain("state-1");
    expect(logged).not.toContain(SHOP.shopName);
  });

  it("logs an unexpected failure as an error", async () => {
    spyOnWarnings();
    const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    mocks.exchangeCode.mockRejectedValue(new Error("database down"));

    await redirectedTo();

    expect(error).toHaveBeenCalledWith(
      "store.connect_failed",
      expect.objectContaining({ reason: "failed" }),
    );
  });
});
