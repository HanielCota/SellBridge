import { beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "e2e-asaas-webhook-token-0123456789abcdef";

const mocks = vi.hoisted(() => ({
  findAccounts: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
  findAccount: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  sync: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  closeBesidePaid: vi.fn<(...input: unknown[]) => Promise<void>>(),
  review: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  environment: {
    APP_URL: "http://localhost:3520",
    ADMIN_EMAILS: ["time@sellbridge.test"],
    ASAAS_API_URL: "https://asaas.test/v3",
    ASAAS_API_KEY: "platform-key",
    ASAAS_WALLET_ID: "wallet_sellbridge",
    ASAAS_WEBHOOK_TOKEN: "e2e-asaas-webhook-token-0123456789abcdef",
  } as Record<string, unknown>,
}));
vi.mock("@sellbridge/database/repositories", () => ({
  findPaymentAccountsByProviderAccount: mocks.findAccounts,
  findSupplierPaymentAccount: mocks.findAccount,
}));
vi.mock("@sellbridge/payments/asaas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/payments/asaas")>()),
  syncAsaasCharge: mocks.sync,
  closeAsaasChargesBesidePaid: mocks.closeBesidePaid,
  refreshAsaasReview: mocks.review,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  tokenCipher: { encrypt: (value: string) => value, decrypt: (value: string) => value },
}));
vi.mock("@/lib/server/environment", () => ({ environment: mocks.environment }));

import { createHmac } from "node:crypto";
import { handleAsaasWebhook } from "./asaas-webhook.server";

const account = { id: "account-1", supplierId: "supplier-1", provider: "asaas" };
const parcel = { id: "parcel-1" };

function synced(moneyTaken: boolean) {
  return { kind: "applied", payment: parcel, charge: { moneyTaken } };
}

function notice(body: unknown, token: string | null = TOKEN, query = ""): Request {
  return new Request(`http://localhost:3520/api/webhooks/asaas${query}`, {
    method: "POST",
    headers: token === null ? {} : { "asaas-access-token": token },
    body: JSON.stringify(body),
  });
}

const paymentNotice = {
  id: "evt_1",
  event: "PAYMENT_RECEIVED",
  account: { id: "acc_1" },
  payment: { id: "pay_1" },
};

beforeEach(() => {
  mocks.findAccounts.mockReset().mockResolvedValue([account]);
  mocks.sync.mockReset().mockResolvedValue(synced(false));
  mocks.closeBesidePaid.mockReset().mockResolvedValue(undefined);
  mocks.review.mockReset().mockResolvedValue({ reviewStatus: "approved", documentsUrl: null });
  mocks.environment.ASAAS_API_KEY = "platform-key";
});

describe("handleAsaasWebhook", () => {
  it("reads back the charge a payment notice names", async () => {
    const response = await handleAsaasWebhook(notice(paymentNotice));

    expect(response.status).toBe(200);
    expect(mocks.findAccounts).toHaveBeenCalledWith(
      {},
      { provider: "asaas", providerAccountId: "acc_1" },
    );
    expect(mocks.sync).toHaveBeenCalledWith(expect.anything(), { account, chargeId: "pay_1" });
  });

  it("closes the parcel's other open charges once a notice says one was paid", async () => {
    mocks.sync.mockResolvedValue(synced(true));

    await handleAsaasWebhook(notice(paymentNotice));

    expect(mocks.closeBesidePaid).toHaveBeenCalledWith(expect.anything(), {
      account,
      payment: parcel,
    });
  });

  it("still accepts a paid notice when closing the other charges fails, for the hourly round to retry", async () => {
    mocks.sync.mockResolvedValue(synced(true));
    mocks.closeBesidePaid.mockRejectedValue(new Error("Asaas answered 503"));

    const response = await handleAsaasWebhook(notice(paymentNotice));

    expect(response.status).toBe(200);
    expect(mocks.closeBesidePaid).toHaveBeenCalledOnce();
  });

  it("leaves the open charges alone for a notice about an unpaid charge", async () => {
    await handleAsaasWebhook(notice(paymentNotice));

    expect(mocks.closeBesidePaid).not.toHaveBeenCalled();
  });

  it("refuses a notice without SellBridge's token", async () => {
    const response = await handleAsaasWebhook(notice(paymentNotice, "wrong-token"));

    expect(response.status).toBe(401);
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("refuses a notice with no token at all", async () => {
    const response = await handleAsaasWebhook(notice(paymentNotice, null));

    expect(response.status).toBe(401);
  });

  it("reads the account review again on an account status notice", async () => {
    const response = await handleAsaasWebhook(
      notice({
        id: "evt_2",
        event: "ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED",
        account: { id: "acc_1" },
      }),
    );

    expect(response.status).toBe(200);
    expect(mocks.review).toHaveBeenCalledWith(expect.anything(), account);
  });

  it("still answers 200 when Asaas cannot be read back, so its queue never pauses", async () => {
    mocks.sync.mockRejectedValue(new Error("Asaas unreachable"));

    const response = await handleAsaasWebhook(notice(paymentNotice));

    expect(response.status).toBe(200);
  });

  it("answers 200 to a body that is not a notice and does nothing", async () => {
    const response = await handleAsaasWebhook(notice({ hello: "world" }));

    expect(response.status).toBe(200);
    expect(mocks.findAccounts).not.toHaveBeenCalled();
  });

  it("answers 404 while protected payments are off", async () => {
    mocks.environment.ASAAS_API_KEY = undefined;

    const response = await handleAsaasWebhook(notice(paymentNotice));

    expect(response.status).toBe(404);
  });
});

describe("handleAsaasWebhook, a supplier's own Asaas account", () => {
  const SUPPLIER_ID = "5f0c9a3e-6a1f-4d7e-9a43-8b2d1c3e4f50";
  const ownAccount = { ...account, supplierId: SUPPLIER_ID, ownAccount: true };
  // Each supplier's token is SellBridge's token signing that supplier's id.
  const ownToken = createHmac("sha256", TOKEN).update(`own-account:${SUPPLIER_ID}`).digest("hex");
  const ownNotice = { id: "evt_2", event: "PAYMENT_RECEIVED", payment: { id: "pay_own" } };

  beforeEach(() => {
    mocks.findAccount.mockReset().mockResolvedValue(ownAccount);
  });

  it("reads back the charge with the supplier's own account", async () => {
    const response = await handleAsaasWebhook(
      notice(ownNotice, ownToken, `?fornecedor=${SUPPLIER_ID}`),
    );

    expect(response.status).toBe(200);
    expect(mocks.sync).toHaveBeenCalledWith(expect.anything(), {
      account: ownAccount,
      chargeId: "pay_own",
    });
    expect(mocks.findAccounts).not.toHaveBeenCalled();
  });

  it("refuses SellBridge's token on a supplier's address", async () => {
    const response = await handleAsaasWebhook(
      notice(ownNotice, TOKEN, `?fornecedor=${SUPPLIER_ID}`),
    );

    expect(response.status).toBe(401);
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("refuses one supplier's token on another supplier's address", async () => {
    const response = await handleAsaasWebhook(
      notice(ownNotice, ownToken, "?fornecedor=0b8f7a6e-1c2d-4e3f-8a9b-7c6d5e4f3a21"),
    );

    expect(response.status).toBe(401);
  });

  it("ignores a notice for a supplier that receives otherwise", async () => {
    mocks.findAccount.mockResolvedValue({ ...ownAccount, ownAccount: false });

    const response = await handleAsaasWebhook(
      notice(ownNotice, ownToken, `?fornecedor=${SUPPLIER_ID}`),
    );

    expect(response.status).toBe(200);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});
