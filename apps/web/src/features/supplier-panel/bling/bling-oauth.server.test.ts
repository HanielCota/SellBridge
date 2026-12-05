import { beforeEach, describe, expect, it, vi } from "vitest";

const SUPPLIER_ID = "8b0f6f7e-1c1f-4d9a-9a39-5c1f6f0b2a11";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<unknown>>(),
  logError: vi.fn<(event: string, fields: unknown) => void>(),
  blingCredentials: vi.fn<() => { clientId: string; clientSecret: string } | null>(),
  consumeErpOAuthState: vi.fn<() => Promise<unknown>>(),
  upsertErpConnection: vi.fn<() => Promise<void>>(),
  exchangeBlingCode: vi.fn<() => Promise<unknown>>(),
  recordImpersonatedCall: vi.fn<() => Promise<void>>(),
  logWarn: vi.fn<(event: string, fields: unknown) => void>(),
  getSupplierCompany: vi.fn<() => Promise<{ cnpj: string; legalName: string } | null>>(),
  freshBlingAccountCnpj: vi.fn<() => Promise<string | null>>(),
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  tokenCipher: { encrypt: (value: string) => `encrypted:${value}` },
}));
vi.mock("@/lib/server/membership", () => ({ listMemberships: vi.fn<() => Promise<[]>>() }));
vi.mock("@/lib/server/app-origin", () => ({ appOriginFor: (url: string) => new URL(url).origin }));
vi.mock("./bling-access.server", () => ({
  blingCredentials: mocks.blingCredentials,
  freshBlingAccountCnpj: mocks.freshBlingAccountCnpj,
}));
vi.mock("@sellbridge/database/repositories", () => ({
  consumeErpOAuthState: mocks.consumeErpOAuthState,
  createErpOAuthState: vi.fn<() => Promise<void>>(),
  findSupplierOfProfile: async () => ({ id: SUPPLIER_ID }),
  getSupplierCompany: mocks.getSupplierCompany,
  upsertErpConnection: mocks.upsertErpConnection,
}));
vi.mock("@sellbridge/marketplaces/bling", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/marketplaces/bling")>()),
  exchangeBlingCode: mocks.exchangeBlingCode,
}));
vi.mock("@/lib/server/impersonation", () => ({
  recordImpersonatedCall: mocks.recordImpersonatedCall,
}));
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
  logger: { error: mocks.logError, warn: mocks.logWarn, info: vi.fn<() => void>() },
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
  mocks.blingCredentials.mockReset();
  mocks.blingCredentials.mockReturnValue(null);
  mocks.consumeErpOAuthState.mockReset();
  mocks.upsertErpConnection.mockReset();
  mocks.exchangeBlingCode.mockReset();
  mocks.recordImpersonatedCall.mockReset();
  mocks.logWarn.mockReset();
  mocks.getSupplierCompany.mockReset();
  mocks.getSupplierCompany.mockResolvedValue({ cnpj: "45723174000110", legalName: "Marca Teste" });
  mocks.freshBlingAccountCnpj.mockReset();
  mocks.freshBlingAccountCnpj.mockResolvedValue("45.723.174/0001-10");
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
    expect(mocks.recordImpersonatedCall).not.toHaveBeenCalled();
    expect(mocks.upsertErpConnection).not.toHaveBeenCalled();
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

describe("supplier Bling connection by a live visit", () => {
  beforeEach(() => {
    mocks.getSession.mockResolvedValue(visitSession(new Date()));
    mocks.blingCredentials.mockReturnValue({ clientId: "client", clientSecret: "secret" });
    vi.mocked(listMemberships).mockResolvedValue([
      { organizationId: "org-1", slug: "marca-teste", kind: "supplier" },
    ]);
    mocks.consumeErpOAuthState.mockResolvedValue({ kind: "supplier", supplierId: SUPPLIER_ID });
    mocks.exchangeBlingCode.mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: new Date(),
    });
  });

  it("sends the visit to Bling's consent page", async () => {
    const response = await handleBlingConnectStart(
      new Request(`${APP}/api/integracoes/bling/conectar?fornecedor=${SUPPLIER_ID}`),
    );

    expect(landingOf(response).hostname).not.toBe(new URL(APP).hostname);
    expect(landingOf(response).searchParams.get("state")).not.toBeNull();
  });

  it("connects Bling and records the call under the admin before saving", async () => {
    const response = await handleBlingConnectCallback(
      new Request(`${APP}/api/integracoes/bling/retorno?code=x&state=y`),
    );

    expect(landingOf(response).searchParams.get("bling")).toBe("conectado");
    expect(mocks.recordImpersonatedCall).toHaveBeenCalledWith({
      impersonatedBy: "admin-1",
      customerId: "customer-1",
      functionName: "supplierBling.connect",
      method: "POST",
    });
    expect(mocks.upsertErpConnection).toHaveBeenCalledTimes(1);
    const [recorded] = mocks.recordImpersonatedCall.mock.invocationCallOrder;
    const [saved] = mocks.upsertErpConnection.mock.invocationCallOrder;
    expect(recorded).toBeLessThan(saved ?? 0);
  });

  it("saves nothing when the record under the admin fails", async () => {
    mocks.recordImpersonatedCall.mockRejectedValue(new Error("trail unavailable"));

    const response = await handleBlingConnectCallback(
      new Request(`${APP}/api/integracoes/bling/retorno?code=x&state=y`),
    );

    expect(landingOf(response).searchParams.get("bling")).toBe("falhou");
    expect(mocks.exchangeBlingCode).not.toHaveBeenCalled();
    expect(mocks.upsertErpConnection).not.toHaveBeenCalled();
  });
});

describe("supplier Bling of another company", () => {
  beforeEach(() => {
    mocks.getSession.mockResolvedValue({
      user: { id: "customer-1", role: "user" },
      session: { impersonatedBy: null, createdAt: new Date(), activeOrganizationId: null },
    });
    mocks.blingCredentials.mockReturnValue({ clientId: "client", clientSecret: "secret" });
    vi.mocked(listMemberships).mockResolvedValue([
      { organizationId: "org-1", slug: "marca-teste", kind: "supplier" },
    ]);
    mocks.consumeErpOAuthState.mockResolvedValue({ kind: "supplier", supplierId: SUPPLIER_ID });
    mocks.exchangeBlingCode.mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: new Date(),
    });
  });

  it("does not save a Bling whose CNPJ is not the one in Marca, and tells the team", async () => {
    mocks.freshBlingAccountCnpj.mockResolvedValue("11.222.333/0001-81");

    const response = await handleBlingConnectCallback(
      new Request(`${APP}/api/integracoes/bling/retorno?code=x&state=y`),
    );

    expect(landingOf(response).searchParams.get("bling")).toBe("outra_empresa");
    expect(mocks.upsertErpConnection).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith("bling.other_company_refused", {
      supplierId: SUPPLIER_ID,
      side: "supplier",
    });
  });

  it("connects before the CNPJ is filled in Marca, leaving the check to each note", async () => {
    mocks.getSupplierCompany.mockResolvedValue(null);

    const response = await handleBlingConnectCallback(
      new Request(`${APP}/api/integracoes/bling/retorno?code=x&state=y`),
    );

    expect(landingOf(response).searchParams.get("bling")).toBe("conectado");
    expect(mocks.freshBlingAccountCnpj).not.toHaveBeenCalled();
    expect(mocks.upsertErpConnection).toHaveBeenCalledTimes(1);
  });
});
