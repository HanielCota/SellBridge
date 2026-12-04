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
vi.mock("@sellbridge/shared/logger", () => ({
  logger: { error: mocks.logError, warn: vi.fn<() => void>(), info: vi.fn<() => void>() },
}));

const { handleBlingConnectCallback, handleBlingConnectStart } =
  await import("./bling-oauth.server");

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
