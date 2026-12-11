import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findActiveDeveloperApiKey: vi.fn<(database: unknown, hash: string) => Promise<unknown>>(),
  touchDeveloperApiKey: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@sellbridge/database/repositories", () => mocks);

const { authenticateDeveloperKey, requireDeveloperScope } =
  await import("./developer-authenticate.server");
const { generateDeveloperKeySecret } = await import("./developer-key-secret.server");

const NOW = new Date("2026-11-25T12:00:00Z");
const DEVELOPERS = ["dev@sellbridge.test"];

function activeKey(overrides: Record<string, unknown> = {}) {
  return {
    id: "key-1",
    createdByUserId: "dev-1",
    name: "Painel",
    prefix: "sb_dev_abcdef",
    scopes: ["orders:read"],
    expiresAt: new Date("2026-12-25T12:00:00Z"),
    creatorEmail: "dev@sellbridge.test",
    creatorEmailVerified: true,
    creatorBanned: false,
    ...overrides,
  };
}

function headersFor(secret: string): Headers {
  return new Headers({ authorization: `Bearer ${secret}` });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findActiveDeveloperApiKey.mockResolvedValue(activeKey());
});

describe("authenticateDeveloperKey", () => {
  it("admits a valid key of a listed developer, looking it up by hash only", async () => {
    const { secret, secretHash } = generateDeveloperKeySecret();

    const result = await authenticateDeveloperKey(headersFor(secret), NOW, DEVELOPERS, undefined);

    expect(result.ok).toBe(true);
    expect(mocks.findActiveDeveloperApiKey).toHaveBeenCalledWith({}, secretHash, NOW);
  });

  it("refuses an organization key without looking it up", async () => {
    const result = await authenticateDeveloperKey(
      headersFor("sb_live_abc"),
      NOW,
      DEVELOPERS,
      undefined,
    );

    expect(result).toMatchObject({ ok: false, problem: { status: 401 } });
    expect(mocks.findActiveDeveloperApiKey).not.toHaveBeenCalled();
  });

  it("refuses a revoked, expired or unknown key", async () => {
    mocks.findActiveDeveloperApiKey.mockResolvedValue(null);
    const { secret } = generateDeveloperKeySecret();

    const result = await authenticateDeveloperKey(headersFor(secret), NOW, DEVELOPERS, undefined);

    expect(result).toMatchObject({ ok: false, problem: { status: 401 } });
  });

  it("refuses the key of a creator removed from the developer list", async () => {
    const { secret } = generateDeveloperKeySecret();

    const result = await authenticateDeveloperKey(
      headersFor(secret),
      NOW,
      ["other@sellbridge.test"],
      undefined,
    );

    expect(result).toMatchObject({ ok: false, problem: { status: 401 } });
    expect(mocks.touchDeveloperApiKey).not.toHaveBeenCalled();
  });

  it("refuses the key of a blocked creator", async () => {
    mocks.findActiveDeveloperApiKey.mockResolvedValue(activeKey({ creatorBanned: true }));
    const { secret } = generateDeveloperKeySecret();

    const result = await authenticateDeveloperKey(headersFor(secret), NOW, DEVELOPERS, undefined);

    expect(result).toMatchObject({ ok: false, problem: { status: 401 } });
  });
});

describe("partner scopes on a key", () => {
  const PARTNER_KEY_SCOPES = [
    "orders:read",
    "accounts:link",
    "stores:connect",
    "store-setups:auto",
    "webhooks:manage",
  ];

  it("keeps the partner scopes on a key of the configured partner", async () => {
    mocks.findActiveDeveloperApiKey.mockResolvedValue(activeKey({ scopes: PARTNER_KEY_SCOPES }));
    const { secret } = generateDeveloperKeySecret();

    const result = await authenticateDeveloperKey(
      headersFor(secret),
      NOW,
      DEVELOPERS,
      "dev@sellbridge.test",
    );

    expect(result).toMatchObject({ ok: true, value: { scopes: PARTNER_KEY_SCOPES } });
  });

  it("drops the partner scopes from a key of any other developer", async () => {
    mocks.findActiveDeveloperApiKey.mockResolvedValue(activeKey({ scopes: PARTNER_KEY_SCOPES }));
    const { secret } = generateDeveloperKeySecret();

    const result = await authenticateDeveloperKey(
      headersFor(secret),
      NOW,
      DEVELOPERS,
      "partner@lojapronta.test",
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.scopes).toEqual(["orders:read"]);
    expect(requireDeveloperScope(result.value, "accounts:link")).toMatchObject({
      ok: false,
      problem: { status: 403 },
    });
  });

  it("drops the partner scopes when no partner is configured", async () => {
    mocks.findActiveDeveloperApiKey.mockResolvedValue(activeKey({ scopes: PARTNER_KEY_SCOPES }));
    const { secret } = generateDeveloperKeySecret();

    const result = await authenticateDeveloperKey(headersFor(secret), NOW, DEVELOPERS, undefined);

    expect(result).toMatchObject({ ok: true, value: { scopes: ["orders:read"] } });
  });
});

describe("requireDeveloperScope", () => {
  const caller = {
    developerApiKeyId: "key-1",
    createdByUserId: "dev-1",
    name: "Painel",
    prefix: "sb_dev_abcdef",
    scopes: ["orders:read" as const],
    expiresAt: NOW,
  };

  it("lets a key read what it was given", () => {
    expect(requireDeveloperScope(caller, "orders:read").ok).toBe(true);
  });

  it("refuses a key without the scope", () => {
    expect(requireDeveloperScope(caller, "stores:read")).toMatchObject({
      ok: false,
      problem: { status: 403 },
    });
  });

  it("refuses the buyer's personal data to a key with orders only", () => {
    expect(requireDeveloperScope(caller, "buyers:personal").ok).toBe(false);
  });
});
