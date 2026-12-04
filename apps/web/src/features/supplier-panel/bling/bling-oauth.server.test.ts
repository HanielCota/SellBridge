import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<unknown>>(),
  logError: vi.fn<(event: string, fields: unknown) => void>(),
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({ tokenCipher: {} }));
vi.mock("@/lib/server/membership", () => ({ listMemberships: vi.fn<() => Promise<[]>>() }));
vi.mock("@/lib/server/app-origin", () => ({ appOriginFor: (url: string) => new URL(url).origin }));
vi.mock("./bling-access.server", () => ({ blingCredentials: () => null }));
vi.mock("@/features/reseller-bling/reseller-bling-oauth.server", () => ({
  finishResellerBlingConnect: vi.fn<() => Promise<Response>>(),
  integrationsPage: vi.fn<() => Response>(),
}));
vi.mock("@/lib/server/auth", () => ({ auth: { api: { getSession: mocks.getSession } } }));
// The team member behind the visits below may still visit: only the hour can end them.
vi.mock("@/lib/server/visiting-staff", () => ({
  findVisitingStaff: async () => ({ role: "admin", banned: false }),
}));
vi.mock("@sellbridge/shared/logger", () => ({
  logger: { error: mocks.logError, warn: vi.fn<() => void>(), info: vi.fn<() => void>() },
}));

const { handleBlingConnectCallback, handleBlingConnectStart } =
  await import("./bling-oauth.server");
const { listMemberships } = await import("@/lib/server/membership");

const APP = "https://app.sellbridge.test";

function landingOf(response: Response): URL {
  return new URL(response.headers.get("location") ?? "");
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.logError.mockReset();
});

describe("supplier Bling connection when something fails on our side", () => {
  it("logs the start failure and lands on the import page with a notice", async () => {
    mocks.getSession.mockRejectedValue(new Error("connection terminated"));

    const response = await handleBlingConnectStart(
      new Request(`${APP}/api/integracoes/bling/conectar?fornecedor=abc`),
    );

    expect(response.status).toBe(302);
    expect(landingOf(response).pathname).toBe("/fornecedor/painel/importar");
    expect(landingOf(response).searchParams.get("bling")).toBe("falhou");
    expect(mocks.logError).toHaveBeenCalledWith("bling.connect_start.failed", expect.anything());
  });

  it("logs the return failure and lands on the import page with a notice", async () => {
    mocks.getSession.mockRejectedValue(new Error("connection terminated"));

    const response = await handleBlingConnectCallback(
      new Request(`${APP}/api/integracoes/bling/retorno?code=x&state=y`),
    );

    expect(response.status).toBe(302);
    expect(landingOf(response).searchParams.get("bling")).toBe("falhou");
    expect(mocks.logError).toHaveBeenCalledWith("bling.connect_callback.failed", expect.anything());
  });
});

const TWO_HOURS_IN_MS = 2 * 60 * 60 * 1000;

function visitSession(startedAt: Date) {
  return {
    user: { id: "customer-1", role: "user" },
    session: { impersonatedBy: "admin-1", createdAt: startedAt, activeOrganizationId: null },
  };
}

describe("supplier Bling connection during a visit to the customer's account", () => {
  beforeEach(() => {
    vi.mocked(listMemberships).mockResolvedValue([]);
  });

  it("sends a visit past its hour to the login page when it starts a connection", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date(Date.now() - TWO_HOURS_IN_MS)));

    const response = await handleBlingConnectStart(
      new Request(`${APP}/api/integracoes/bling/conectar?fornecedor=abc`),
    );

    expect(landingOf(response).pathname).toBe("/login");
  });

  it("sends a visit past its hour to the login page when Bling sends it back", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date(Date.now() - TWO_HOURS_IN_MS)));

    const response = await handleBlingConnectCallback(
      new Request(`${APP}/api/integracoes/bling/retorno?code=x&state=y`),
    );

    expect(landingOf(response).pathname).toBe("/login");
    expect(mocks.logError).not.toHaveBeenCalled();
  });

  it("keeps a visit that is still on signed in", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date()));

    const response = await handleBlingConnectStart(
      new Request(`${APP}/api/integracoes/bling/conectar?fornecedor=abc`),
    );

    expect(landingOf(response).pathname).toBe("/fornecedor/painel/importar");
    expect(landingOf(response).searchParams.get("bling")).toBe("indisponivel");
  });
});
