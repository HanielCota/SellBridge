import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT_ID = "reseller-org-1";
const COMPANY_CNPJ = "45723174000110";

const mocks = vi.hoisted(() => ({
  findBillingHolder: vi.fn<() => Promise<unknown>>(),
  upsertResellerErpConnection: vi.fn<() => Promise<void>>(),
  exchangeBlingCode: vi.fn<() => Promise<unknown>>(),
  freshBlingAccountCnpj: vi.fn<() => Promise<string | null>>(),
  logWarn: vi.fn<(event: string, fields: unknown) => void>(),
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  tokenCipher: { encrypt: (value: string) => `encrypted:${value}` },
}));
vi.mock("@/lib/server/membership", () => ({
  listMemberships: async () => [{ organizationId: TENANT_ID, slug: "loja-da-ana", kind: "seller" }],
}));
vi.mock("@/lib/server/tenant-session", () => ({ requireSellerRequest: vi.fn<() => void>() }));
vi.mock("@/lib/server/impersonation", () => ({
  recordImpersonatedCall: async () => {},
}));
vi.mock("@/lib/server/app-origin", () => ({ appOriginFor: (url: string) => new URL(url).origin }));
vi.mock("@/features/supplier-panel/bling/bling-access.server", () => ({
  blingCredentials: () => ({ clientId: "client", clientSecret: "secret" }),
  freshBlingAccountCnpj: mocks.freshBlingAccountCnpj,
}));
vi.mock("@sellbridge/database/repositories", () => ({
  createResellerErpOAuthState: vi.fn<() => Promise<void>>(),
  findBillingHolder: mocks.findBillingHolder,
  upsertResellerErpConnection: mocks.upsertResellerErpConnection,
}));
vi.mock("@sellbridge/marketplaces/bling", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/marketplaces/bling")>()),
  exchangeBlingCode: mocks.exchangeBlingCode,
}));
vi.mock("@sellbridge/shared/logger", () => ({
  logger: { error: vi.fn<() => void>(), warn: mocks.logWarn, info: vi.fn<() => void>() },
}));

const { finishResellerBlingConnect } = await import("./reseller-bling-oauth.server");

const APP = "https://app.sellbridge.test";

async function connect(): Promise<URL> {
  const response = await finishResellerBlingConnect(
    new Request(`${APP}/api/integracoes/bling/retorno?code=x&state=y`),
    { tenantId: TENANT_ID, userId: "user-1", impersonatedBy: null, code: "x" },
  );
  return new URL(response.headers.get("location") ?? "");
}

beforeEach(() => {
  mocks.findBillingHolder.mockReset();
  mocks.findBillingHolder.mockResolvedValue({ company: { cnpj: COMPANY_CNPJ } });
  mocks.upsertResellerErpConnection.mockReset();
  mocks.exchangeBlingCode.mockReset();
  mocks.exchangeBlingCode.mockResolvedValue({
    accessToken: "access",
    refreshToken: "refresh",
    expiresAt: new Date(),
  });
  mocks.freshBlingAccountCnpj.mockReset();
  mocks.logWarn.mockReset();
});

describe("reseller Bling connection and the company's CNPJ", () => {
  it("saves the Bling of the reseller's own company", async () => {
    mocks.freshBlingAccountCnpj.mockResolvedValue("45.723.174/0001-10");

    const landing = await connect();

    expect(landing.searchParams.get("bling")).toBe("conectado");
    expect(mocks.upsertResellerErpConnection).toHaveBeenCalledTimes(1);
  });

  it("does not save a Bling of another company, and tells the team", async () => {
    mocks.freshBlingAccountCnpj.mockResolvedValue("11.222.333/0001-81");

    const landing = await connect();

    expect(landing.pathname).toBe("/integracoes");
    expect(landing.searchParams.get("bling")).toBe("outra_empresa");
    expect(mocks.upsertResellerErpConnection).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith("bling.other_company_refused", {
      tenantId: TENANT_ID,
      side: "reseller",
    });
  });

  it("does not save a Bling without a CNPJ", async () => {
    mocks.freshBlingAccountCnpj.mockResolvedValue(null);

    const landing = await connect();

    expect(landing.searchParams.get("bling")).toBe("outra_empresa");
    expect(mocks.upsertResellerErpConnection).not.toHaveBeenCalled();
  });

  it("asks for the company's CNPJ when it left the registration meanwhile", async () => {
    mocks.findBillingHolder.mockResolvedValue({ company: null });

    const landing = await connect();

    expect(landing.searchParams.get("bling")).toBe("sem_empresa");
    expect(mocks.upsertResellerErpConnection).not.toHaveBeenCalled();
  });
});
