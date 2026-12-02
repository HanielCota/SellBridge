import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  environment: {
    APP_URL: "https://app.sellbridge.test",
    ADMIN_EMAILS: ["time@sellbridge.test"],
    ASAAS_API_URL: "https://asaas.test/v3",
    ASAAS_API_KEY: "platform-key",
    ASAAS_WALLET_ID: "11111111-2222-4333-8444-555555555555",
    ASAAS_WEBHOOK_TOKEN: "t".repeat(40),
    ASAAS_OWN_ACCOUNTS_ENABLED: true,
  },
  findAccount: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  findPayment: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  saveOwn: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  decide: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
  syncCharge: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  findSupplierPaymentAccount: mocks.findAccount,
  findShipmentPaymentById: mocks.findPayment,
  saveOwnAsaasAccount: mocks.saveOwn,
  decideOwnAsaasWallet: mocks.decide,
}));
vi.mock("@sellbridge/payments/asaas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/payments/asaas")>()),
  syncAsaasCharge: mocks.syncCharge,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  tokenCipher: { encrypt: (value: string) => value, decrypt: (value: string) => value },
}));
vi.mock("@/lib/server/environment", () => ({ environment: mocks.environment }));

import { logger } from "@sellbridge/shared/logger";
import {
  decideSupplierOwnAsaasWallet,
  saveSupplierOwnAsaasWallet,
  syncOwnAccountCharge,
} from "./asaas-own-account.server";

const SUPPLIER_ID = "5f0c9a3e-6a1f-4d7e-9a43-8b2d1c3e4f50";
const WALLET = "0b0e5f0c-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
const supplier = {
  supplierId: SUPPLIER_ID,
  userId: "user-1",
  actor: { viewerKind: "supplier", impersonatedBy: null },
  walletId: WALLET,
} as const;

beforeEach(() => {
  mocks.environment.ASAAS_OWN_ACCOUNTS_ENABLED = true;
  mocks.findAccount.mockResolvedValue(null);
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const mock of [
    mocks.findAccount,
    mocks.findPayment,
    mocks.saveOwn,
    mocks.decide,
    mocks.syncCharge,
  ]) {
    mock.mockReset();
  }
});

describe("saveSupplierOwnAsaasWallet", () => {
  test("saves the wallet for the team to check and puts it on Problemas", async () => {
    const result = await saveSupplierOwnAsaasWallet(supplier);

    expect(result).toEqual({ walletId: WALLET });
    expect(mocks.saveOwn).toHaveBeenCalledWith(
      {},
      { supplierId: SUPPLIER_ID, userId: "user-1", walletId: WALLET },
    );
    expect(logger.error).toHaveBeenCalledWith(
      "asaas.own_wallet_to_check",
      expect.objectContaining({ problemKey: `asaas.own_wallet:${SUPPLIER_ID}` }),
    );
  });

  test("refuses while the own-account option is off", async () => {
    mocks.environment.ASAAS_OWN_ACCOUNTS_ENABLED = false;

    await expect(saveSupplierOwnAsaasWallet(supplier)).rejects.toThrow("ainda não está disponível");
    expect(mocks.saveOwn).not.toHaveBeenCalled();
  });

  test("never replaces a subaccount SellBridge opened", async () => {
    mocks.findAccount.mockResolvedValue({ ownAccount: false, accessTokenEnc: "enc:key" });

    await expect(saveSupplierOwnAsaasWallet(supplier)).rejects.toThrow(
      "já foi aberta pelo SellBridge",
    );
    expect(mocks.saveOwn).not.toHaveBeenCalled();
  });

  test("refuses SellBridge's own wallet", async () => {
    await expect(
      saveSupplierOwnAsaasWallet({ ...supplier, walletId: mocks.environment.ASAAS_WALLET_ID }),
    ).rejects.toThrow("do SellBridge");
  });

  test("refuses a team member visiting the supplier's panel", async () => {
    await expect(
      saveSupplierOwnAsaasWallet({
        ...supplier,
        actor: { viewerKind: "supplier", impersonatedBy: "staff-1" },
      }),
    ).rejects.toThrow("Durante a visita da equipe");
    expect(mocks.saveOwn).not.toHaveBeenCalled();
  });
});

describe("decideSupplierOwnAsaasWallet", () => {
  test("tells the team to reload when the supplier changed the wallet meanwhile", async () => {
    mocks.decide.mockResolvedValue(false);

    await expect(
      decideSupplierOwnAsaasWallet({
        supplierId: SUPPLIER_ID,
        walletId: WALLET,
        approved: true,
        staffUserId: "staff-1",
      }),
    ).rejects.toThrow("trocou o Wallet ID");
  });
});

describe("syncOwnAccountCharge", () => {
  test("records a charge SellBridge's account issued for a supplier's own account", async () => {
    mocks.findPayment.mockResolvedValue({ provider: "asaas", supplierId: SUPPLIER_ID });
    mocks.findAccount.mockResolvedValue({ ownAccount: true, supplierId: SUPPLIER_ID });

    const handled = await syncOwnAccountCharge({
      chargeId: "pay_1",
      externalReference: "0b8f7a6e-1c2d-4e3f-8a9b-7c6d5e4f3a21",
    });

    expect(handled).toBe(true);
    expect(mocks.syncCharge).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ chargeId: "pay_1" }),
    );
  });

  test("leaves a notice about a subaccount's parcel to the subaccount's own notices", async () => {
    mocks.findPayment.mockResolvedValue({ provider: "asaas", supplierId: SUPPLIER_ID });
    mocks.findAccount.mockResolvedValue({ ownAccount: false, supplierId: SUPPLIER_ID });

    const handled = await syncOwnAccountCharge({
      chargeId: "pay_1",
      externalReference: "0b8f7a6e-1c2d-4e3f-8a9b-7c6d5e4f3a21",
    });

    expect(handled).toBe(false);
    expect(mocks.syncCharge).not.toHaveBeenCalled();
  });

  test("ignores a reference that is not a parcel payment", async () => {
    const handled = await syncOwnAccountCharge({
      chargeId: "pay_1",
      externalReference: "plan:pro",
    });

    expect(handled).toBe(false);
    expect(mocks.findPayment).not.toHaveBeenCalled();
  });
});
