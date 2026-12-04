import { beforeEach, describe, expect, it, vi } from "vitest";

const TWO_HOURS_IN_MS = 2 * 60 * 60 * 1000;
const APP = "https://app.sellbridge.test";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<unknown>>(),
  consumePaymentOAuthState: vi.fn<() => Promise<null>>(),
}));

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({ tokenCipher: {} }));
vi.mock("@/lib/server/membership", () => ({ listMemberships: async () => [] }));
vi.mock("@/lib/server/app-origin", () => ({ appOriginFor: (url: string) => new URL(url).origin }));
vi.mock("@/lib/server/auth", () => ({ auth: { api: { getSession: mocks.getSession } } }));
// The team member behind the visits below may still visit: only the hour can end them.
vi.mock("@/lib/server/visiting-staff", () => ({
  findVisitingStaff: async () => ({ role: "admin", banned: false }),
}));
vi.mock("./mercado-pago-accounts.server", () => ({
  mercadoPagoSettings: () => null,
  mercadoPagoRedirectUri: () => `${APP}/api/integracoes/mercado-pago/retorno`,
}));
vi.mock("@sellbridge/database/repositories", () => ({
  consumePaymentOAuthState: mocks.consumePaymentOAuthState,
  createPaymentOAuthState: vi.fn<() => Promise<void>>(),
  findSupplierOfProfile: vi.fn<() => Promise<null>>(),
  upsertSupplierPaymentAccount: vi.fn<() => Promise<void>>(),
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
