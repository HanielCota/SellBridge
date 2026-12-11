import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findPartnerAccount: vi.fn<() => Promise<unknown>>(),
  findPartnerAccountKeyOwner: vi.fn<() => Promise<unknown>>(),
  findLinkedOwner: vi.fn<() => Promise<unknown>>(),
  recordTermsAcceptance: vi.fn<() => Promise<void>>(),
  savePublishAuthorization: vi.fn<() => Promise<Date>>(),
  claimPartnerIdempotencyKey: vi.fn<() => Promise<boolean>>(),
}));

vi.mock("@/lib/server/database", () => ({
  database: { transaction: async (run: (transaction: object) => unknown) => run({}) },
}));
vi.mock("@/lib/server/environment", () => ({
  environment: { APP_URL: "https://app.sellbridge.test/", DEVELOPER_EMAILS: [] },
}));
vi.mock("@sellbridge/database/repositories", () => mocks);

const {
  createDeveloperPartnerAccount,
  createPartnerAccountBodySchema,
  getDeveloperPartnerAccount,
  recordDeveloperPartnerConsents,
} = await import("./accounts.server");

const CALLER = {
  developerApiKeyId: "key-1",
  createdByUserId: "dev-1",
  name: "Loja Pronta",
  prefix: "sb_dev_abcdef",
  scopes: ["accounts:link" as const],
  expiresAt: new Date("2027-01-01T00:00:00Z"),
};

const AUTHORIZATION = {
  text: "Autorizo a Loja Pronta e o SellBridge a montar e publicar minha loja na Shopee.",
  textVersion: "1",
  acceptedAt: "2026-12-10T07:10:00Z",
  ip: "203.0.113.5",
  userAgent: "Mozilla/5.0",
};

async function recordConsents(termsVersion: string, idempotencyKey: string | null = null) {
  const body = { termsVersion, publishAuthorization: AUTHORIZATION };
  return recordDeveloperPartnerConsents.handle({
    caller: CALLER,
    params: { subject: "lp_user_1" },
    body,
    idempotencyKey,
    rawBody: JSON.stringify(body),
    requestId: "request-1",
    now: new Date("2026-12-10T08:00:00Z"),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findPartnerAccount.mockResolvedValue({
    outcome: "created",
    organizationId: "org-1",
    supportTicketId: null,
    ownerConfirmed: true,
  });
  mocks.findPartnerAccountKeyOwner.mockResolvedValue({ keyOwnerUserId: "dev-1" });
  mocks.findLinkedOwner.mockResolvedValue({ userId: "user-1", organizationId: "org-1" });
  mocks.savePublishAuthorization.mockResolvedValue(new Date("2026-12-10T07:10:00Z"));
  mocks.claimPartnerIdempotencyKey.mockResolvedValue(true);
});

describe("createPartnerAccountBodySchema", () => {
  it("trims and lowercases the e-mail and keeps only the CPF digits", () => {
    const parsed = createPartnerAccountBodySchema.parse({
      subject: "lp_user_1",
      email: "  Aluna@Example.COM ",
      name: "Maria Silva",
      cpf: "529.982.247-25",
    });

    expect(parsed).toMatchObject({ email: "aluna@example.com", cpf: "52998224725" });
  });

  it("refuses a CPF whose check digits do not match", () => {
    const parsed = createPartnerAccountBodySchema.safeParse({
      subject: "lp_user_1",
      email: "aluna@example.com",
      name: "Maria Silva",
      cpf: "12345678900",
    });

    expect(parsed.success).toBe(false);
  });

  it("refuses a one-letter name", () => {
    const parsed = createPartnerAccountBodySchema.safeParse({
      subject: "lp_user_1",
      email: "aluna@example.com",
      name: "M",
    });

    expect(parsed.success).toBe(false);
  });
});

describe("recordDeveloperPartnerConsents", () => {
  it("records the current terms and the authorization", async () => {
    const answer = await recordConsents(TERMS_VERSION);

    expect(answer).toEqual({
      data: { termsVersion: TERMS_VERSION, publishAuthorizedAt: "2026-12-10T07:10:00.000Z" },
    });
    expect(mocks.recordTermsAcceptance).toHaveBeenCalledWith({}, "user-1", TERMS_VERSION);
    expect(mocks.savePublishAuthorization).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ organizationId: "org-1", textVersion: "1", ip: "203.0.113.5" }),
    );
  });

  it("refuses old terms and tells the current version", async () => {
    const attempt = recordConsents("2020-01-01");

    await expect(attempt).rejects.toMatchObject({
      problem: {
        status: 422,
        code: "terms_version_outdated",
        extensions: { currentVersion: TERMS_VERSION },
      },
    });
    expect(mocks.savePublishAuthorization).not.toHaveBeenCalled();
  });

  it("refuses a student whose account is with support", async () => {
    mocks.findPartnerAccount.mockResolvedValue({
      outcome: "needs_support",
      organizationId: null,
      supportTicketId: "ticket-1",
      ownerConfirmed: false,
    });

    const attempt = recordConsents(TERMS_VERSION);

    await expect(attempt).rejects.toMatchObject({
      problem: { status: 409, code: "account_needs_support" },
    });
  });

  it("refuses an unknown student", async () => {
    mocks.findPartnerAccount.mockResolvedValue(null);

    const attempt = recordConsents(TERMS_VERSION);

    await expect(attempt).rejects.toMatchObject({
      problem: { status: 404, code: "subject_not_found" },
    });
  });

  it("refuses an Idempotency-Key already used for another request", async () => {
    mocks.claimPartnerIdempotencyKey.mockResolvedValue(false);

    const attempt = recordConsents(TERMS_VERSION, "consents:lp_user_1");

    await expect(attempt).rejects.toMatchObject({
      problem: { status: 409, code: "idempotency_conflict" },
    });
  });
});

describe("a linked account its owner has not confirmed", () => {
  beforeEach(() => {
    mocks.findPartnerAccount.mockResolvedValue({
      outcome: "linked_by_cpf",
      organizationId: "org-1",
      supportTicketId: null,
      ownerConfirmed: false,
    });
  });

  it("refuses consents before writing anything", async () => {
    const attempt = recordConsents(TERMS_VERSION, "consents:lp_user_1");

    await expect(attempt).rejects.toMatchObject({
      problem: { status: 409, code: "owner_confirmation_required" },
    });
    expect(mocks.claimPartnerIdempotencyKey).not.toHaveBeenCalled();
    expect(mocks.recordTermsAcceptance).not.toHaveBeenCalled();
    expect(mocks.savePublishAuthorization).not.toHaveBeenCalled();
  });

  it("shows only that it is pending, with no organization or shop", async () => {
    const response = await getDeveloperPartnerAccount.handle({
      caller: CALLER,
      params: { subject: "lp_user_1" },
      query: {},
      requestId: "request-1",
      now: new Date("2026-12-10T08:00:00Z"),
    });

    expect(response.data).toEqual({
      outcome: "linked_by_cpf",
      ownerConfirmed: false,
      organizationId: null,
      termsVersion: null,
      publishAuthorizedAt: null,
      shopeeStore: null,
    });
    expect(mocks.findLinkedOwner).not.toHaveBeenCalled();
  });
});

describe("partner calls from a key of another owner", () => {
  const OTHER_OWNER = { ...CALLER, developerApiKeyId: "key-9", createdByUserId: "dev-9" };
  const NOT_FOUND = { problem: { status: 404, code: "subject_not_found" } };

  beforeEach(() => {
    mocks.findPartnerAccountKeyOwner.mockResolvedValue({ keyOwnerUserId: "dev-1" });
  });

  it("does not record consents for a student another owner's key linked", async () => {
    const body = { termsVersion: TERMS_VERSION, publishAuthorization: AUTHORIZATION };

    const attempt = recordDeveloperPartnerConsents.handle({
      caller: OTHER_OWNER,
      params: { subject: "lp_user_1" },
      body,
      idempotencyKey: "consents:lp_user_1",
      rawBody: JSON.stringify(body),
      requestId: "request-1",
      now: new Date("2026-12-10T08:00:00Z"),
    });

    await expect(attempt).rejects.toMatchObject(NOT_FOUND);
    expect(mocks.claimPartnerIdempotencyKey).not.toHaveBeenCalled();
    expect(mocks.recordTermsAcceptance).not.toHaveBeenCalled();
    expect(mocks.savePublishAuthorization).not.toHaveBeenCalled();
  });

  it("does not show the status of a student another owner's key linked", async () => {
    const attempt = getDeveloperPartnerAccount.handle({
      caller: OTHER_OWNER,
      params: { subject: "lp_user_1" },
      query: {},
      requestId: "request-1",
      now: new Date("2026-12-10T08:00:00Z"),
    });

    await expect(attempt).rejects.toMatchObject(NOT_FOUND);
    expect(mocks.findPartnerAccount).not.toHaveBeenCalled();
  });

  it("does not answer for a student another owner's key linked when creating", async () => {
    const body = { subject: "lp_user_1", email: "aluna@example.com", name: "Ana Souza" };

    const attempt = createDeveloperPartnerAccount.handle({
      caller: OTHER_OWNER,
      params: {},
      body,
      idempotencyKey: "accounts:lp_user_1",
      rawBody: JSON.stringify(body),
      requestId: "request-1",
      now: new Date("2026-12-10T08:00:00Z"),
    });

    await expect(attempt).rejects.toMatchObject(NOT_FOUND);
    expect(mocks.claimPartnerIdempotencyKey).not.toHaveBeenCalled();
    expect(mocks.findPartnerAccount).not.toHaveBeenCalled();
  });
});
