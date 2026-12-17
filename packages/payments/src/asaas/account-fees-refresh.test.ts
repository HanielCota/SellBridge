import { createDatabase } from "@sellbridge/database/client";
import type { SupplierPaymentAccount } from "@sellbridge/database/repositories";
import { STANDARD_ASAAS_FEE_RATES } from "@sellbridge/shared/payer-fee";
import { beforeEach, describe, expect, test } from "vitest";
import { payerFeeRatesOf } from "./account-fees.ts";
import type { AsaasContext } from "./context.ts";

const asaas = { pixFee: 0.99, answers: true, calls: 0 };

async function fakeAsaas(): Promise<Response> {
  asaas.calls += 1;
  if (!asaas.answers) {
    return new Response("{}", { status: 503, headers: { "content-type": "application/json" } });
  }
  const fees = {
    payment: {
      pix: { fixedFeeValue: asaas.pixFee, type: "FIXED" },
      creditCard: { operationValue: 0.49, oneInstallmentPercentage: 2.99 },
    },
  };
  return new Response(JSON.stringify(fees), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const context: AsaasContext = {
  // Never connected: reading the fee table touches no database.
  database: createDatabase("postgres://unused:unused@localhost:1/unused"),
  cipher: { encrypt: (value: string) => `enc:${value}`, decrypt: (value: string) => value },
  settings: {
    apiUrl: "https://asaas.test/v3",
    apiKey: "platform-key",
    walletId: "wallet_sellbridge",
    webhookToken: "t".repeat(40),
  },
  fetchImplementation: fakeAsaas,
};

let accountNumber = 0;

/** A fresh account each test, so no rates are remembered from another one. */
function newAccount(): SupplierPaymentAccount {
  accountNumber += 1;
  return {
    id: `account-${accountNumber}`,
    supplierId: "5f0c9a3e-6a1f-4d7e-9a43-8b2d1c3e4f50",
    provider: "asaas",
    providerAccountId: `acc_${accountNumber}`,
    status: "connected",
    accessTokenEnc: "supplier-key",
    refreshTokenEnc: null,
    expiresAt: null,
    lastError: null,
    walletId: "wallet_supplier",
    ownAccount: false,
    reviewStatus: "approved",
    connectedByUserId: null,
    connectedAt: new Date(),
    updatedAt: new Date(),
  };
}

const NOW = new Date("2026-12-15T12:00:00Z");
const FOURTEEN_MINUTES_LATER = new Date("2026-12-15T12:14:00Z");
const SIXTEEN_MINUTES_LATER = new Date("2026-12-15T12:16:00Z");
const HALF_A_MINUTE_LATER = new Date("2026-12-15T12:00:30Z");
const TWO_MINUTES_LATER = new Date("2026-12-15T12:02:00Z");

describe("payerFeeRatesOf", () => {
  beforeEach(() => {
    asaas.pixFee = 0.99;
    asaas.answers = true;
    asaas.calls = 0;
  });

  test("keeps the account's rates for a few minutes", async () => {
    const account = newAccount();
    await payerFeeRatesOf(context, account, NOW);
    asaas.pixFee = 1.49;

    const rates = await payerFeeRatesOf(context, account, FOURTEEN_MINUTES_LATER);

    expect(rates.pixFixedCents).toBe(99);
  });

  test("reads the new rates from Asaas once 15 minutes passed", async () => {
    const account = newAccount();
    await payerFeeRatesOf(context, account, NOW);
    asaas.pixFee = 1.49;

    const rates = await payerFeeRatesOf(context, account, SIXTEEN_MINUTES_LATER);

    expect(rates.pixFixedCents).toBe(149);
  });

  test("uses the standard rates when Asaas does not answer", async () => {
    const account = newAccount();
    asaas.answers = false;

    const rates = await payerFeeRatesOf(context, account, NOW);

    expect(rates).toEqual(STANDARD_ASAAS_FEE_RATES);
  });

  test("does not ask Asaas again for a minute after it did not answer", async () => {
    const account = newAccount();
    asaas.answers = false;
    await payerFeeRatesOf(context, account, NOW);
    const callsAfterFailure = asaas.calls;
    asaas.answers = true;

    const rates = await payerFeeRatesOf(context, account, HALF_A_MINUTE_LATER);

    expect(rates).toEqual(STANDARD_ASAAS_FEE_RATES);
    expect(asaas.calls).toBe(callsAfterFailure);
  });

  test("asks Asaas again once the minute after a failure passed", async () => {
    const account = newAccount();
    asaas.answers = false;
    await payerFeeRatesOf(context, account, NOW);
    asaas.answers = true;

    const rates = await payerFeeRatesOf(context, account, TWO_MINUTES_LATER);

    expect(rates.pixFixedCents).toBe(99);
  });
});
