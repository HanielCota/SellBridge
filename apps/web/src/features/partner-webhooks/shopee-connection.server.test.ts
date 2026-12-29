import type { PartnerShopeeConnection } from "@sellbridge/database/repositories";
import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  lojaProntaBridgeConfig: vi.fn<() => { secret: string; origin: string }>(() => ({
    secret: "s",
    origin: "https://membros.example",
  })),
  findPartnerAccount: vi.fn<() => Promise<unknown>>(),
  findPartnerAccountKeyOwner: vi.fn<() => Promise<unknown>>(),
  findLinkedOwner: vi.fn<() => Promise<unknown>>(),
  findLatestAcceptedTermsVersion: vi.fn<() => Promise<string | null>>(),
  listConnectedShopeeShops: vi.fn<() => Promise<unknown[]>>(),
  createPartnerShopeeConnection: vi.fn<(database: unknown, values: object) => Promise<unknown>>(),
  findPartnerShopeeConnectionByState: vi.fn<() => Promise<unknown>>(),
  claimPartnerShopeeConnection: vi.fn<() => Promise<unknown>>(),
  finishPartnerShopeeConnection: vi.fn<() => Promise<void>>(),
  findStoreToReconnect: vi.fn<() => Promise<unknown>>(),
  upsertStoreConnection: vi.fn<() => Promise<unknown>>(),
  findPartnerEndpointForSubject: vi.fn<() => Promise<unknown>>(),
  insertPartnerDelivery: vi.fn<(database: unknown, values: object) => Promise<string>>(),
  exchangeCode: vi.fn<() => Promise<unknown>>(),
  enqueueStoreOrderCatchUp: vi.fn<(job: unknown) => Promise<void>>(),
}));

vi.mock("@sellbridge/database/repositories", () => mocks);
vi.mock("@/lib/server/database", () => ({
  database: { transaction: async (run: (transaction: object) => unknown) => run({}) },
}));
vi.mock("@/lib/server/environment", () => ({ environment: { NODE_ENV: "test" } }));
vi.mock("@/features/billing/billing-config.server", () => ({ billingRules: () => null }));
vi.mock("@/lib/server/marketplaces", () => ({
  connectors: { shopee: { isConfigured: () => true, exchangeCode: mocks.exchangeCode } },
  oauthCallbackUrl: () => "https://app.sellbridge.test/api/oauth/shopee/callback",
  oauthAuthorizationUrl: (_marketplace: string, request: { state: string }) =>
    `https://partner.shopeemobile.com/auth?state=${request.state}`,
  tokenCipher: { encrypt: (value: string) => `enc:${value}` },
}));

vi.mock("@/lib/server/queues", () => ({
  enqueueStoreOrderCatchUp: mocks.enqueueStoreOrderCatchUp,
}));

const { completePartnerShopeeConnection, hashConnectionState, startPartnerShopeeConnection } =
  await import("./shopee-connection.server");

const RETURN_URL = "https://membros.example/minha-loja/shopee/retorno";
const NOW = new Date("2026-12-10T07:00:00Z");

const PARTNER = { createdByUserId: "partner-owner" };
const OTHER_PARTNER = { createdByUserId: "other-partner-owner" };

function start(returnUrl = RETURN_URL, caller = PARTNER) {
  return startPartnerShopeeConnection({
    subject: "lp_1",
    returnUrl,
    developerApiKeyId: "key-1",
    caller,
    now: NOW,
  });
}

const PENDING: PartnerShopeeConnection = {
  id: "connection-1",
  developerApiKeyId: "key-1",
  subject: "lp_1",
  organizationId: "org-1",
  userId: "user-1",
  stateHash: hashConnectionState("state-1"),
  codeVerifier: "verifier",
  returnUrl: RETURN_URL,
  status: "pending",
  failureReason: null,
  storeId: null,
  expiresAt: new Date(Date.now() + 60_000),
  createdAt: NOW,
  completedAt: null,
};

function callbackRequest(query: string) {
  return new Request(`https://app.sellbridge.test/api/oauth/shopee/callback?${query}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findPartnerAccount.mockResolvedValue({
    outcome: "created",
    organizationId: "org-1",
    ownerConfirmed: true,
  });
  mocks.findPartnerAccountKeyOwner.mockResolvedValue({ keyOwnerUserId: "partner-owner" });
  mocks.findLinkedOwner.mockResolvedValue({ userId: "user-1", organizationId: "org-1" });
  mocks.findLatestAcceptedTermsVersion.mockResolvedValue(TERMS_VERSION);
  mocks.listConnectedShopeeShops.mockResolvedValue([]);
  mocks.createPartnerShopeeConnection.mockImplementation(async (_database, values) => ({
    ...values,
    id: "connection-1",
  }));
  mocks.claimPartnerShopeeConnection.mockResolvedValue(PENDING);
  mocks.findStoreToReconnect.mockResolvedValue(null);
  mocks.findPartnerEndpointForSubject.mockResolvedValue({ id: "endpoint-1" });
  mocks.insertPartnerDelivery.mockResolvedValue("event-1");
});

describe("startPartnerShopeeConnection", () => {
  it("refuses a return address outside the Loja Pronta origin", async () => {
    await expect(start("https://evil.example/retorno")).rejects.toMatchObject({
      problem: { status: 422, code: "return_url_not_allowed" },
    });
  });

  it("treats a student linked by another partner as unknown", async () => {
    await expect(start(RETURN_URL, OTHER_PARTNER)).rejects.toMatchObject({
      problem: { status: 404, code: "subject_not_found" },
    });
    expect(mocks.createPartnerShopeeConnection).not.toHaveBeenCalled();
  });

  it("waits until the owner of a linked account confirms it", async () => {
    mocks.findPartnerAccount.mockResolvedValue({
      outcome: "linked",
      organizationId: "org-1",
      ownerConfirmed: false,
    });

    await expect(start()).rejects.toMatchObject({
      problem: { status: 409, code: "owner_confirmation_required" },
    });
    expect(mocks.createPartnerShopeeConnection).not.toHaveBeenCalled();
  });

  it("asks for the current terms first", async () => {
    mocks.findLatestAcceptedTermsVersion.mockResolvedValue(null);

    await expect(start()).rejects.toMatchObject({
      problem: { status: 412, code: "terms_not_accepted" },
    });
  });

  it("answers with the shop already connected instead of a new address", async () => {
    mocks.listConnectedShopeeShops.mockResolvedValue([{ storeId: "store-1", shopId: "99" }]);

    const started = await start();

    expect(started).toEqual({
      status: "already_connected",
      storeId: "store-1",
      shopUrl: "https://shopee.com.br/shop/99",
    });
  });

  it("stores only a hash of the state and lets the address live 15 minutes", async () => {
    const started = await start();

    expect("authorizationUrl" in started).toBe(true);
    if (!("authorizationUrl" in started)) {
      return;
    }
    const state = new URL(started.authorizationUrl).searchParams.get("state") ?? "";
    expect(mocks.createPartnerShopeeConnection).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ stateHash: hashConnectionState(state), returnUrl: RETURN_URL }),
    );
    expect(started.expiresAt.toISOString()).toBe("2026-12-10T07:15:00.000Z");
  });
});

describe("completePartnerShopeeConnection", () => {
  it("saves the shop and sends her straight back to Loja Pronta", async () => {
    mocks.exchangeCode.mockResolvedValue({
      tokens: { accessToken: "a", refreshToken: "r", expiresAt: NOW },
      shop: { externalShopId: "99", shopName: "Loja da Maria" },
    });
    mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1" });

    const response = await completePartnerShopeeConnection(
      callbackRequest("code=c&shop_id=99&state=state-1"),
      PENDING,
    );

    expect(response.headers.get("location")).toBe(
      `${RETURN_URL}?connection=connection-1&result=connected`,
    );
    expect(mocks.insertPartnerDelivery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: "store.connected",
        data: expect.objectContaining({ storeId: "store-1", shopId: "99" }),
      }),
    );
  });

  describe("sales missed while the shop had no access", () => {
    beforeEach(() => {
      mocks.exchangeCode.mockResolvedValue({
        tokens: { accessToken: "a", refreshToken: "r", expiresAt: NOW },
        shop: { externalShopId: "99", shopName: "Loja da Maria" },
      });
      mocks.upsertStoreConnection.mockResolvedValue({ id: "store-1" });
    });

    it("asks the worker to read them when the shop comes back", async () => {
      const firstConnectedAt = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
      mocks.findStoreToReconnect.mockResolvedValue({
        id: "store-1",
        connectedAt: firstConnectedAt,
      });

      await completePartnerShopeeConnection(
        callbackRequest("code=c&shop_id=99&state=state-1"),
        PENDING,
      );

      expect(mocks.enqueueStoreOrderCatchUp).toHaveBeenCalledWith({
        storeConnectionId: "store-1",
        since: firstConnectedAt.toISOString(),
      });
    });

    it("reads nothing for a shop connected for the first time", async () => {
      await completePartnerShopeeConnection(
        callbackRequest("code=c&shop_id=99&state=state-1"),
        PENDING,
      );

      expect(mocks.enqueueStoreOrderCatchUp).not.toHaveBeenCalled();
    });

    it("still reports the shop as connected when the request fails", async () => {
      mocks.findStoreToReconnect.mockResolvedValue({ id: "store-1", connectedAt: NOW });
      mocks.enqueueStoreOrderCatchUp.mockRejectedValue(new Error("Redis is down"));

      const response = await completePartnerShopeeConnection(
        callbackRequest("code=c&shop_id=99&state=state-1"),
        PENDING,
      );

      expect(response.headers.get("location")).toContain("result=connected");
    });
  });

  it("returns a refusal at Shopee as denied", async () => {
    const response = await completePartnerShopeeConnection(
      callbackRequest("error=access_denied&state=state-1"),
      PENDING,
    );

    expect(response.headers.get("location")).toBe(
      `${RETURN_URL}?connection=connection-1&result=failed&reason=denied`,
    );
    expect(mocks.insertPartnerDelivery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: "store.connection_failed" }),
    );
  });

  it("answers expired after the 15 minutes", async () => {
    mocks.claimPartnerShopeeConnection.mockResolvedValue({
      ...PENDING,
      expiresAt: new Date(Date.now() - 1),
    });

    const response = await completePartnerShopeeConnection(
      callbackRequest("code=c&shop_id=99&state=state-1"),
      PENDING,
    );

    expect(response.headers.get("location")).toContain("reason=expired");
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
  });

  it("reports a shop of another account as shop_in_other_account", async () => {
    mocks.exchangeCode.mockResolvedValue({
      tokens: { accessToken: "a", refreshToken: null, expiresAt: NOW },
      shop: { externalShopId: "99", shopName: "Loja" },
    });
    const { conflictError } = await import("@sellbridge/shared/errors");
    mocks.upsertStoreConnection.mockRejectedValue(conflictError("in use"));

    const response = await completePartnerShopeeConnection(
      callbackRequest("code=c&shop_id=99&state=state-1"),
      PENDING,
    );

    expect(response.headers.get("location")).toContain("reason=shop_in_other_account");
  });

  it("tells the partner to finish the Shopee seller registration when Shopee asks for it", async () => {
    const { marketplaceError } = await import("@sellbridge/marketplaces");
    mocks.exchangeCode.mockRejectedValue(
      marketplaceError("Falta terminar seu cadastro de vendedor na Shopee", {
        retryable: false,
        status: 403,
        causes: ["error_kyc_auth"],
      }),
    );

    const response = await completePartnerShopeeConnection(
      callbackRequest("code=c&shop_id=99&state=state-1"),
      PENDING,
    );

    expect(response.headers.get("location")).toContain("reason=seller_registration");
    expect(mocks.insertPartnerDelivery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: "store.connection_failed",
        data: expect.objectContaining({ reason: "seller_registration" }),
      }),
    );
  });

  it("tells the partner the shop is banned when Shopee says so", async () => {
    const { marketplaceError } = await import("@sellbridge/marketplaces");
    mocks.exchangeCode.mockRejectedValue(
      marketplaceError("shop banned", { retryable: false, status: 403, causes: ["shop_banned"] }),
    );

    const response = await completePartnerShopeeConnection(
      callbackRequest("code=c&shop_id=99&state=state-1"),
      PENDING,
    );

    expect(response.headers.get("location")).toContain("reason=shop_banned");
  });

  it("keeps the generic reason for a Shopee refusal it does not know", async () => {
    const { marketplaceError } = await import("@sellbridge/marketplaces");
    mocks.exchangeCode.mockRejectedValue(
      marketplaceError("refused", { retryable: false, status: 403, causes: ["error_unknown"] }),
    );

    const response = await completePartnerShopeeConnection(
      callbackRequest("code=c&shop_id=99&state=state-1"),
      PENDING,
    );

    expect(response.headers.get("location")).toContain("reason=error");
  });

  it("never connects twice with the same state", async () => {
    mocks.claimPartnerShopeeConnection.mockResolvedValue(null);

    const response = await completePartnerShopeeConnection(
      callbackRequest("code=c&shop_id=99&state=state-1"),
      { ...PENDING, status: "connected" },
    );

    expect(response.headers.get("location")).toContain("result=connected");
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
  });
});
