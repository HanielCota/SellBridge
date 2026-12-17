import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apply: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  markError: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
}));
vi.mock("./charge-sync.ts", () => ({ applyAsaasCharge: mocks.apply }));
vi.mock("@sellbridge/database/repositories", () => ({
  markSupplierPaymentAccountError: mocks.markError,
}));

import { createDatabase } from "@sellbridge/database/client";
import type { SupplierPaymentAccount } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { payAsaasChargeByCard } from "./card-payment.ts";
import type { AsaasContext } from "./context.ts";

type Reply = { status: number; body: unknown } | "timeout";
const requests: { method: string; path: string; body: unknown }[] = [];
let replies: Reply[] = [];

async function fakeAsaas(url: string, init: RequestInit = {}): Promise<Response> {
  const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
  requests.push({ method: init.method ?? "GET", path: new URL(url).pathname, body });
  const reply = replies.shift() ?? { status: 500, body: {} };
  if (reply === "timeout") {
    throw new DOMException("The operation timed out.", "TimeoutError");
  }
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { "content-type": "application/json" },
  });
}

const context: AsaasContext = {
  // Never connected: every database call here is a mock.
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

const CARD_NUMBER = "4111111111111111";
const card = {
  holderName: "ANA REVENDEDORA",
  number: CARD_NUMBER,
  expiryMonth: "05",
  expiryYear: "2031",
  securityCode: "123",
};
const holder = {
  name: "Ana Revendedora",
  email: "ana@revenda.test",
  cpfCnpj: "52998224725",
  postalCode: "01001000",
  addressNumber: "10",
  phone: "11987654321",
};
const payment = { account, chargeId: "pay_1", card, holder };

function charge(status: string) {
  return { id: "pay_1", status, value: 80, billingType: "CREDIT_CARD" };
}

beforeEach(() => {
  requests.length = 0;
  replies = [];
  mocks.apply.mockReset();
  mocks.markError.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("payAsaasChargeByCard", () => {
  test("sends the card to the open charge and records it as paid", async () => {
    replies = [
      { status: 200, body: charge("PENDING") },
      { status: 200, body: charge("CONFIRMED") },
    ];

    const outcome = await payAsaasChargeByCard(context, payment);

    expect(outcome).toEqual({ kind: "paid" });
    expect(requests.slice(1)).toEqual([
      {
        method: "POST",
        path: "/v3/payments/pay_1/payWithCreditCard",
        body: {
          creditCard: {
            holderName: "ANA REVENDEDORA",
            number: CARD_NUMBER,
            expiryMonth: "05",
            expiryYear: "2031",
            ccv: "123",
          },
          creditCardHolderInfo: holder,
        },
      },
    ]);
    expect(mocks.apply).toHaveBeenCalledWith(context, {
      account,
      charge: expect.objectContaining({ id: "pay_1", status: "CONFIRMED" }),
    });
  });

  test("says the risk check is still looking when Asaas holds the payment for review", async () => {
    replies = [
      { status: 200, body: charge("PENDING") },
      { status: 200, body: charge("AWAITING_RISK_ANALYSIS") },
    ];

    const outcome = await payAsaasChargeByCard(context, payment);

    expect(outcome).toEqual({ kind: "under_review" });
  });

  test("reports a refused card without logging what was typed", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    replies = [
      { status: 200, body: charge("PENDING") },
      {
        status: 400,
        body: {
          errors: [
            {
              code: "invalid_creditCard",
              description: `Transação não autorizada para o cartão ${CARD_NUMBER}`,
            },
          ],
        },
      },
    ];

    const outcome = await payAsaasChargeByCard(context, payment);

    expect(outcome).toEqual({ kind: "refused" });
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CARD_NUMBER);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("123");
  });

  test("reads the charge back after a timeout instead of charging the card again", async () => {
    replies = [
      { status: 200, body: charge("PENDING") },
      "timeout",
      { status: 200, body: charge("CONFIRMED") },
    ];

    const outcome = await payAsaasChargeByCard(context, payment);

    expect(outcome).toEqual({ kind: "paid" });
    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v3/payments/pay_1",
      "POST /v3/payments/pay_1/payWithCreditCard",
      "GET /v3/payments/pay_1",
    ]);
  });

  test("tells the payer to wait when the timed-out charge still looks unpaid", async () => {
    replies = [
      { status: 200, body: charge("PENDING") },
      "timeout",
      { status: 200, body: charge("PENDING") },
    ];

    const outcome = await payAsaasChargeByCard(context, payment);

    expect(outcome).toEqual({ kind: "unconfirmed" });
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(1);
  });

  test("never sends the card to a charge opened for Pix", async () => {
    replies = [{ status: 200, body: { ...charge("PENDING"), billingType: "PIX" } }];

    const outcome = await payAsaasChargeByCard(context, payment);

    expect(outcome).toEqual({ kind: "not_open" });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test("never charges a card again on a charge already paid, and records it as paid", async () => {
    replies = [{ status: 200, body: charge("CONFIRMED") }];

    const outcome = await payAsaasChargeByCard(context, payment);

    expect(outcome).toEqual({ kind: "paid" });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
    expect(mocks.apply).toHaveBeenCalledWith(context, {
      account,
      charge: expect.objectContaining({ id: "pay_1", status: "CONFIRMED" }),
    });
  });

  test("reports a charge already in the risk check without sending the card again", async () => {
    replies = [{ status: 200, body: charge("AWAITING_RISK_ANALYSIS") }];

    const outcome = await payAsaasChargeByCard(context, payment);

    expect(outcome).toEqual({ kind: "under_review" });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test("never sends the card to an overdue charge", async () => {
    replies = [{ status: 200, body: charge("OVERDUE") }];

    const outcome = await payAsaasChargeByCard(context, payment);

    expect(outcome).toEqual({ kind: "not_open" });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  test("never tells the payer the bank refused the card when Asaas only asked to wait", async () => {
    replies = [
      { status: 200, body: charge("PENDING") },
      {
        status: 400,
        body: {
          errors: [
            {
              code: "invalid_action",
              description:
                "Serviço temporariamente indisponível devido a excesso de consultas. Tente novamente mais tarde.",
            },
          ],
        },
      },
    ];

    const failure = await payAsaasChargeByCard(context, payment).catch((error: unknown) => error);

    expect(failure).toMatchObject({ name: "AsaasError", status: 400 });
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  test("passes other refusals on without the descriptions Asaas sent", async () => {
    replies = [
      { status: 200, body: charge("PENDING") },
      {
        status: 422,
        body: {
          errors: [{ code: "invalid_object", description: `Cartão ${CARD_NUMBER} inválido` }],
        },
      },
    ];

    const failure = await payAsaasChargeByCard(context, payment).catch((error: unknown) => error);

    expect(failure).toMatchObject({ name: "AsaasError", status: 422, codes: ["invalid_object"] });
    expect(JSON.stringify(failure)).not.toContain(CARD_NUMBER);
    expect(failure).toHaveProperty("issues", []);
  });
});

/** Every line the real logger writes, at every level, while `run` goes. */
async function writtenLines(
  run: () => Promise<unknown>,
): Promise<{ lines: string; result: unknown }> {
  vi.stubEnv("LOG_LEVEL", "debug");
  const written: unknown[] = [];
  const capture = (chunk: unknown) => {
    written.push(chunk);
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(capture);
  vi.spyOn(process.stderr, "write").mockImplementation(capture);
  const result = await run().catch((error: unknown) => error);
  vi.unstubAllEnvs();
  return { lines: written.map(String).join("\n"), result };
}

/** What a caller sees of a failure: its message, its fields and its causes. */
function failureText(result: unknown): string {
  if (!(result instanceof Error)) return JSON.stringify(result);
  return JSON.stringify({
    result,
    message: result.message,
    stack: result.stack,
    cause: result.cause,
  });
}

describe("the card leaves SellBridge only towards Asaas", () => {
  const SECURITY_CODE = "7319";
  const secretPayment = { ...payment, card: { ...card, securityCode: SECURITY_CODE } };
  const echo = {
    errors: [
      { code: "invalid_creditCard", description: `Cartão ${CARD_NUMBER} CVV ${SECURITY_CODE}` },
    ],
  };

  const scenarios: { name: string; replies: Reply[] }[] = [
    {
      name: "a refusal that echoes the card",
      replies: [
        { status: 200, body: charge("PENDING") },
        { status: 400, body: echo },
      ],
    },
    {
      name: "a server error that echoes the card, then a timeout reading back",
      replies: [{ status: 200, body: charge("PENDING") }, { status: 500, body: echo }, "timeout"],
    },
    {
      name: "a timeout on the payment and on the read back",
      replies: [{ status: 200, body: charge("PENDING") }, "timeout", "timeout"],
    },
    {
      name: "a refused key that echoes the card",
      replies: [
        { status: 200, body: charge("PENDING") },
        { status: 401, body: echo },
      ],
    },
    {
      name: "an answer that is not a charge but echoes the card",
      replies: [
        { status: 200, body: charge("PENDING") },
        { status: 200, body: echo },
      ],
    },
  ];

  for (const scenario of scenarios) {
    test(`keeps the card out of the logs and the error after ${scenario.name}`, async () => {
      replies = [...scenario.replies];

      const { lines, result } = await writtenLines(async () =>
        payAsaasChargeByCard(context, secretPayment),
      );

      expect(lines).not.toContain(CARD_NUMBER);
      expect(lines).not.toContain(SECURITY_CODE);
      expect(failureText(result)).not.toContain(CARD_NUMBER);
      expect(failureText(result)).not.toContain(SECURITY_CODE);
    });
  }

  test("sends the card in one request, to Asaas's payment address only", async () => {
    const addresses: string[] = [];
    const recording: AsaasContext = {
      ...context,
      fetchImplementation: async (url, init) => {
        addresses.push(
          `${init?.method ?? "GET"} ${url} ${typeof init?.body === "string" && init.body.includes(CARD_NUMBER)}`,
        );
        return fakeAsaas(url, init);
      },
    };
    replies = [
      { status: 200, body: charge("PENDING") },
      { status: 200, body: charge("CONFIRMED") },
    ];

    await payAsaasChargeByCard(recording, secretPayment);

    expect(addresses).toEqual([
      "GET https://asaas.test/v3/payments/pay_1 false",
      "POST https://asaas.test/v3/payments/pay_1/payWithCreditCard true",
    ]);
  });
});
