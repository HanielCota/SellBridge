import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  lojaProntaBridgeConfig: vi.fn<() => { secret: string; origin: string }>(() => ({
    secret: "s",
    origin: "http://127.0.0.1:3100",
  })),
  findPartnerWebhookEndpoint: vi.fn<() => Promise<unknown>>(),
  savePartnerWebhookEndpoint:
    vi.fn<
      (database: unknown, values: { url: string; secretEnc: string | null }) => Promise<unknown>
    >(),
  deletePartnerWebhookEndpoint: vi.fn<() => Promise<boolean>>(),
  environment: { NODE_ENV: "development" },
}));

vi.mock("@sellbridge/database/repositories", () => mocks);
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({ environment: mocks.environment }));
vi.mock("@/lib/server/marketplaces", () => ({
  tokenCipher: { encrypt: (value: string) => `enc:${value}` },
}));

const { savePartnerWebhookSettings } = await import("./webhook-endpoint-settings.server");

const CREATED_AT = new Date("2026-12-10T07:00:00Z");

function save(url: string, rotate = false) {
  return savePartnerWebhookSettings({
    developerApiKeyId: "key-1",
    url,
    rotate,
    now: CREATED_AT,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.environment.NODE_ENV = "development";
  mocks.savePartnerWebhookEndpoint.mockImplementation(async (_database, values) => ({
    id: "endpoint-1",
    url: values.url,
    createdAt: CREATED_AT,
  }));
});

describe("savePartnerWebhookSettings", () => {
  it("returns a whsec secret once, on creation, and stores it encrypted", async () => {
    mocks.findPartnerWebhookEndpoint.mockResolvedValue(null);

    const saved = await save("http://127.0.0.1:3100/api/sellbridge/events");

    expect(saved.secret).toMatch(/^whsec_[\w-]{43}$/);
    expect(mocks.savePartnerWebhookEndpoint).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ secretEnc: `enc:${saved.secret}` }),
    );
  });

  it("keeps the secret hidden when only the address changes", async () => {
    mocks.findPartnerWebhookEndpoint.mockResolvedValue({ id: "endpoint-1" });

    const saved = await save("http://127.0.0.1:3100/api/sellbridge/events");

    expect(saved.secret).toBeNull();
    expect(mocks.savePartnerWebhookEndpoint).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ secretEnc: null }),
    );
  });

  it("returns a new secret when asked to rotate", async () => {
    mocks.findPartnerWebhookEndpoint.mockResolvedValue({ id: "endpoint-1" });

    const saved = await save("http://127.0.0.1:3100/api/sellbridge/events", true);

    expect(saved.secret).toMatch(/^whsec_/);
  });

  it("refuses an address outside the Loja Pronta origin", async () => {
    await expect(save("http://127.0.0.1:9999/events")).rejects.toMatchObject({
      problem: { status: 422, code: "return_url_not_allowed" },
    });
  });

  it("refuses plain http in production", async () => {
    mocks.environment.NODE_ENV = "production";

    await expect(save("http://127.0.0.1:3100/api/sellbridge/events")).rejects.toMatchObject({
      problem: { code: "return_url_not_allowed" },
    });
  });
});
