import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  environment: {
    APP_URL: "https://app.sellbridge.test",
    ADMIN_EMAILS: ["time@sellbridge.test"],
    ASAAS_API_URL: "https://api.asaas.com/v3",
    ASAAS_API_KEY: "platform-key",
    ASAAS_WALLET_ID: "11111111-2222-4333-8444-555555555555",
    ASAAS_WEBHOOK_TOKEN: "t".repeat(40),
    ASAAS_OWN_ACCOUNTS_ENABLED: true,
  },
  findAccount: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  knownDocuments: vi.fn<(...input: unknown[]) => Promise<string[]>>(),
  saveOwn: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  connect: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  findSupplierPaymentAccount: mocks.findAccount,
  findSupplierKnownDocuments: mocks.knownDocuments,
  saveOwnAsaasAccount: mocks.saveOwn,
}));
vi.mock("@sellbridge/payments/asaas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/payments/asaas")>()),
  connectOwnAsaasAccount: mocks.connect,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  tokenCipher: { encrypt: (value: string) => `enc:${value}`, decrypt: (value: string) => value },
}));
vi.mock("@/lib/server/environment", () => ({ environment: mocks.environment }));

import { OwnAsaasAccountRefusedError } from "@sellbridge/payments/asaas";
import { connectSupplierOwnAsaasAccount } from "./asaas-own-account.server";

const SUPPLIER_ID = "5f0c9a3e-6a1f-4d7e-9a43-8b2d1c3e4f50";
const KEY = "$aact_prod_000MzkwODA2MWY2OGM3MWRlMDU2NWM3MzJlNzZmNGZhZGY6OjA";
const supplier = {
  supplierId: SUPPLIER_ID,
  userId: "user-1",
  actor: { viewerKind: "supplier", impersonatedBy: null },
  apiKey: ` ${KEY} `,
} as const;

beforeEach(() => {
  mocks.environment.ASAAS_OWN_ACCOUNTS_ENABLED = true;
  mocks.findAccount.mockResolvedValue(null);
  mocks.knownDocuments.mockResolvedValue(["12345678000190"]);
  mocks.connect.mockResolvedValue({
    walletId: "wallet_own",
    document: "12345678000190",
    holderName: "Cestaria Própria Ltda",
  });
});

afterEach(() => {
  for (const mock of [mocks.findAccount, mocks.knownDocuments, mocks.saveOwn, mocks.connect]) {
    mock.mockReset();
  }
});

describe("connectSupplierOwnAsaasAccount", () => {
  test("keeps the key, encrypted, only after Asaas checked it", async () => {
    const result = await connectSupplierOwnAsaasAccount(supplier);

    expect(result).toEqual({ holderName: "Cestaria Própria Ltda", document: "12345678000190" });
    expect(mocks.connect).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        apiKey: KEY,
        knownDocuments: ["12345678000190"],
        webhook: expect.objectContaining({
          url: `https://app.sellbridge.test/api/webhooks/asaas?fornecedor=${SUPPLIER_ID}`,
          authToken: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      }),
    );
    expect(mocks.saveOwn).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ accessTokenEnc: `enc:${KEY}`, walletId: "wallet_own" }),
    );
  });

  test("asks nothing of Asaas while the option is off", async () => {
    mocks.environment.ASAAS_OWN_ACCOUNTS_ENABLED = false;

    await expect(connectSupplierOwnAsaasAccount(supplier)).rejects.toThrow(
      "ainda não está disponível",
    );
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  test("explains a text that is not an Asaas key without asking Asaas", async () => {
    await expect(
      connectSupplierOwnAsaasAccount({ ...supplier, apiKey: "minha-chave" }),
    ).rejects.toThrow("começa com $aact_");
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  test("tells the supplier Asaas refused the key, and keeps nothing", async () => {
    mocks.connect.mockRejectedValue(new OwnAsaasAccountRefusedError("key_refused"));

    await expect(connectSupplierOwnAsaasAccount(supplier)).rejects.toThrow(
      "O Asaas não aceitou essa chave",
    );
    expect(mocks.saveOwn).not.toHaveBeenCalled();
  });

  test("names the CNPJ of an account that is not the supplier's", async () => {
    mocks.connect.mockRejectedValue(
      new OwnAsaasAccountRefusedError("other_document", "98765432000110"),
    );

    await expect(connectSupplierOwnAsaasAccount(supplier)).rejects.toThrow("98.765.432/0001-10");
    expect(mocks.saveOwn).not.toHaveBeenCalled();
  });

  test("never replaces a subaccount SellBridge opened", async () => {
    mocks.findAccount.mockResolvedValue({ ownAccount: false, accessTokenEnc: "subaccount-key" });

    await expect(connectSupplierOwnAsaasAccount(supplier)).rejects.toThrow(
      "já foi aberta pelo SellBridge",
    );
    expect(mocks.connect).not.toHaveBeenCalled();
  });
});
