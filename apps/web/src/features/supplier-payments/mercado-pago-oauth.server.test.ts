import { beforeEach, describe, expect, it, vi } from "vitest";

const TWO_HOURS_IN_MS = 2 * 60 * 60 * 1000;
const APP = "https://app.sellbridge.test";
const SUPPLIER_ID = "5f0c9a3e-6a1f-4d7e-9a43-8b2d1c3e4f50";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<unknown>>(),
  consumePaymentOAuthState: vi.fn<() => Promise<{ supplierId: string } | null>>(),
  listMemberships: vi.fn<() => Promise<unknown[]>>(),
  mercadoPagoSettings: vi.fn<() => unknown>(),
  upsertSupplierPaymentAccount: vi.fn<() => Promise<void>>(),
  exchangeMercadoPagoCode: vi.fn<() => Promise<unknown>>(),
  recordImpersonatedCall: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  tokenCipher: { encrypt: (value: string) => `encrypted:${value}` },
}));
vi.mock("@/lib/server/membership", () => ({ listMemberships: mocks.listMemberships }));
vi.mock("@/lib/server/app-origin", () => ({ appOriginFor: (url: string) => new URL(url).origin }));
vi.mock("@/lib/server/auth", () => ({ auth: { api: { getSession: mocks.getSession } } }));
// The team member behind the visits below may still visit: only the hour can end them.
vi.mock("@/lib/server/visiting-staff", () => ({
  findVisitingStaff: async () => ({ role: "admin", banned: false }),
}));
vi.mock("./mercado-pago-accounts.server", () => ({
  mercadoPagoSettings: mocks.mercadoPagoSettings,
  mercadoPagoRedirectUri: () => `${APP}/api/integracoes/mercado-pago/retorno`,
}));
vi.mock("@sellbridge/database/repositories", () => ({
  consumePaymentOAuthState: mocks.consumePaymentOAuthState,
  createPaymentOAuthState: vi.fn<() => Promise<void>>(),
  findSupplierOfProfile: async () => ({ id: SUPPLIER_ID }),
  upsertSupplierPaymentAccount: mocks.upsertSupplierPaymentAccount,
}));
vi.mock("@sellbridge/payments/mercado-pago", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/payments/mercado-pago")>()),
  exchangeMercadoPagoCode: mocks.exchangeMercadoPagoCode,
}));
vi.mock("@/lib/server/impersonation", () => ({
  recordImpersonatedCall: mocks.recordImpersonatedCall,
}));

const { handleMercadoPagoConnectCallback, handleMercadoPagoConnectStart } =
  await import("./mercado-pago-oauth.server");

function landingOf(response: Response): URL {
  return new URL(response.headers.get("location") ?? "");
}

function visitSession(startedAt: Date) {
  return {
    user: { id: "customer-1", role: "user" },
    session: { impersonatedBy: "admin-1", createdAt: startedAt, activeOrganizationId: null },
  };
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.consumePaymentOAuthState.mockReset();
  mocks.consumePaymentOAuthState.mockResolvedValue(null);
  mocks.listMemberships.mockReset();
  mocks.listMemberships.mockResolvedValue([]);
  mocks.mercadoPagoSettings.mockReset();
  mocks.mercadoPagoSettings.mockReturnValue(null);
  mocks.upsertSupplierPaymentAccount.mockReset();
  mocks.exchangeMercadoPagoCode.mockReset();
  mocks.recordImpersonatedCall.mockReset();
});

describe("Mercado Pago connection during a visit to the customer's account", () => {
  it("sends a visit past its hour to the login page when it starts a connection", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date(Date.now() - TWO_HOURS_IN_MS)));

    const response = await handleMercadoPagoConnectStart(
      new Request(`${APP}/api/integracoes/mercado-pago/conectar?fornecedor=abc`),
    );

    expect(landingOf(response).pathname).toBe("/login");
  });

  it("sends a visit past its hour to the login page, without reading the state, on the way back", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date(Date.now() - TWO_HOURS_IN_MS)));

    const response = await handleMercadoPagoConnectCallback(
      new Request(`${APP}/api/integracoes/mercado-pago/retorno?code=x&state=y`),
    );

    expect(landingOf(response).pathname).toBe("/login");
    expect(mocks.consumePaymentOAuthState).not.toHaveBeenCalled();
    expect(mocks.recordImpersonatedCall).not.toHaveBeenCalled();
    expect(mocks.upsertSupplierPaymentAccount).not.toHaveBeenCalled();
  });

  it("keeps a visit that is still on signed in", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date()));

    const response = await handleMercadoPagoConnectStart(
      new Request(`${APP}/api/integracoes/mercado-pago/conectar?fornecedor=abc`),
    );

    expect(landingOf(response).pathname).toBe("/fornecedor/painel/recebimentos");
    expect(landingOf(response).searchParams.get("mercadopago")).toBe("indisponivel");
  });
});

describe("Mercado Pago connection by a live visit", () => {
  beforeEach(() => {
    mocks.getSession.mockResolvedValue(visitSession(new Date()));
    mocks.mercadoPagoSettings.mockReturnValue({
      clientId: "client",
      clientSecret: "secret",
      webhookSecret: "webhook",
      testMode: true,
      apiUrl: "https://api.mercadopago.test",
      authUrl: "https://auth.mercadopago.test",
    });
    mocks.listMemberships.mockResolvedValue([
      { organizationId: "org-1", slug: "marca-teste", kind: "supplier" },
    ]);
    mocks.consumePaymentOAuthState.mockResolvedValue({ supplierId: SUPPLIER_ID });
    mocks.exchangeMercadoPagoCode.mockResolvedValue({
      accountId: "123",
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: new Date(),
    });
  });

  it("sends the visit to Mercado Pago's consent page", async () => {
    const response = await handleMercadoPagoConnectStart(
      new Request(`${APP}/api/integracoes/mercado-pago/conectar?fornecedor=${SUPPLIER_ID}`),
    );

    expect(landingOf(response).origin).toBe("https://auth.mercadopago.test");
    expect(landingOf(response).searchParams.get("state")).not.toBeNull();
  });

  it("links the account and records the call under the admin before saving", async () => {
    const response = await handleMercadoPagoConnectCallback(
      new Request(`${APP}/api/integracoes/mercado-pago/retorno?code=x&state=y`),
    );

    expect(landingOf(response).searchParams.get("mercadopago")).toBe("ligada");
    expect(mocks.recordImpersonatedCall).toHaveBeenCalledWith({
      impersonatedBy: "admin-1",
      customerId: "customer-1",
      functionName: "supplierMercadoPago.connect",
      method: "POST",
    });
    expect(mocks.upsertSupplierPaymentAccount).toHaveBeenCalledTimes(1);
    const [recorded] = mocks.recordImpersonatedCall.mock.invocationCallOrder;
    const [saved] = mocks.upsertSupplierPaymentAccount.mock.invocationCallOrder;
    expect(recorded).toBeLessThan(saved ?? 0);
  });

  it("saves nothing when the record under the admin fails", async () => {
    mocks.recordImpersonatedCall.mockRejectedValue(new Error("trail unavailable"));

    const response = await handleMercadoPagoConnectCallback(
      new Request(`${APP}/api/integracoes/mercado-pago/retorno?code=x&state=y`),
    );

    expect(landingOf(response).searchParams.get("mercadopago")).toBe("falhou");
    expect(mocks.exchangeMercadoPagoCode).not.toHaveBeenCalled();
    expect(mocks.upsertSupplierPaymentAccount).not.toHaveBeenCalled();
  });
});
