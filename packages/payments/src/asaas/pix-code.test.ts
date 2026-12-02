import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  markError: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  markSupplierPaymentAccountError: mocks.markError,
}));

import { createDatabase } from "@sellbridge/database/client";
import type { SupplierPaymentAccount } from "@sellbridge/database/repositories";
import type { AsaasContext } from "./context.ts";
import { asaasDateTime, pixValidUntil, readAsaasPixCode } from "./pix-code.ts";

type Reply = { status: number; body: unknown };
const requests: string[] = [];
let replies: Reply[] = [];

async function fakeAsaas(url: string, init: RequestInit = {}): Promise<Response> {
  requests.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
  const reply = replies.shift() ?? { status: 500, body: {} };
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { "content-type": "application/json" },
  });
}

const context: AsaasContext = {
  // Never connected: the only database call here is a mock.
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

const account: SupplierPaymentAccount = {
  id: "account-1",
  supplierId: "5f0c9a3e-6a1f-4d7e-9a43-8b2d1c3e4f50",
  provider: "asaas",
  providerAccountId: "acc_1",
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

const QR_CODE = {
  encodedImage: "iVBORw0KGgo=",
  payload: "00020101021226820014br.gov.bcb.pix",
  expirationDate: "2027-12-12 23:59:59",
};
const MISSING_KEY = {
  status: 400,
  body: {
    errors: [
      {
        code: "invalid_action",
        description:
          "Você não possui uma chave Pix cadastrada para recebimentos de cobranças via Pix.",
      },
    ],
  },
};

beforeEach(() => {
  requests.length = 0;
  replies = [];
  mocks.markError.mockReset();
});

describe("readAsaasPixCode", () => {
  test("returns the QR code, the copy code and the due date as the deadline", async () => {
    replies = [{ status: 200, body: QR_CODE }];

    const code = await readAsaasPixCode(context, {
      account,
      chargeId: "pay_1",
      dueDate: "2026-12-12",
    });

    expect(code).toEqual({
      qrCodePngBase64: "iVBORw0KGgo=",
      copyCode: "00020101021226820014br.gov.bcb.pix",
      validUntil: new Date("2026-12-12T23:59:59-03:00"),
    });
    expect(requests).toEqual(["GET /v3/payments/pay_1/pixQrCode"]);
  });

  test("gives an account without a Pix key a random one and asks again", async () => {
    replies = [
      MISSING_KEY,
      { status: 200, body: { id: "key_1", status: "AWAITING_ACTIVATION" } },
      { status: 200, body: QR_CODE },
    ];

    const code = await readAsaasPixCode(context, { account, chargeId: "pay_1", dueDate: null });

    expect(code.copyCode).toBe(QR_CODE.payload);
    expect(requests).toEqual([
      "GET /v3/payments/pay_1/pixQrCode",
      "POST /v3/pix/addressKeys",
      "GET /v3/payments/pay_1/pixQrCode",
    ]);
  });

  test("passes any other refusal on without creating a key", async () => {
    replies = [
      {
        status: 404,
        body: { errors: [{ code: "not_found", description: "Cobrança não encontrada" }] },
      },
    ];

    await expect(
      readAsaasPixCode(context, { account, chargeId: "pay_1", dueDate: null }),
    ).rejects.toMatchObject({ name: "AsaasError", status: 404 });
    expect(requests).toEqual(["GET /v3/payments/pay_1/pixQrCode"]);
  });

  test("refuses a QR image that is not base64", async () => {
    replies = [{ status: 200, body: { ...QR_CODE, encodedImage: "<svg onload=alert(1)>" } }];

    await expect(
      readAsaasPixCode(context, { account, chargeId: "pay_1", dueDate: null }),
    ).rejects.toThrow("Unexpected Asaas answer");
  });
});

describe("pixValidUntil", () => {
  test("keeps the code's own expiry when it comes before the due date", () => {
    const until = pixValidUntil("2026-12-10 23:59:59", "2026-12-12");

    expect(until).toEqual(new Date("2026-12-10T23:59:59-03:00"));
  });

  test("is null when Asaas gives neither date", () => {
    expect(pixValidUntil(null, null)).toBeNull();
  });
});

describe("asaasDateTime", () => {
  test("reads a date-time without offset as Brasília time", () => {
    expect(asaasDateTime("2026-12-10 08:00:00")).toEqual(new Date("2026-12-10T11:00:00Z"));
  });

  test("keeps an explicit offset", () => {
    expect(asaasDateTime("2026-12-10T08:00:00Z")).toEqual(new Date("2026-12-10T08:00:00Z"));
  });

  test("is null for a date in any other format", () => {
    expect(asaasDateTime("10/12/2026")).toBeNull();
  });
});
