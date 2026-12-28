import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findPayment: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  listCheckouts: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
  apply: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  saveEscrow: vi.fn<(...input: unknown[]) => Promise<void>>(),
  saveProviderFee: vi.fn<(...input: unknown[]) => Promise<void>>(),
  markReleased: vi.fn<(...input: unknown[]) => Promise<void>>(),
  claimRelease: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
  claimRefund: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
  markRefundFailed: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
  markError: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
  savePreference: vi.fn<(...input: unknown[]) => Promise<void>>(),
  releaseReservation: vi.fn<(...input: unknown[]) => Promise<void>>(),
  saveAccount: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  markProtected: vi.fn<(...input: unknown[]) => Promise<void>>(),
  claimReturnRefund: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
  markReturnRefunded: vi.fn<(...input: unknown[]) => Promise<void>>(),
  markReturnRefundRefused: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  findShipmentPaymentById: mocks.findPayment,
  listShipmentPaymentCheckouts: mocks.listCheckouts,
  applyProviderPayment: mocks.apply,
  saveShipmentPaymentEscrow: mocks.saveEscrow,
  saveShipmentPaymentProviderFee: mocks.saveProviderFee,
  markEscrowReleased: mocks.markReleased,
  claimEscrowRelease: mocks.claimRelease,
  claimPaymentRefund: mocks.claimRefund,
  markPaymentRefundRefused: mocks.markRefundFailed,
  markSupplierPaymentAccountError: mocks.markError,
  savePaymentPreference: mocks.savePreference,
  releaseShipmentPaymentReservation: mocks.releaseReservation,
  saveAsaasAccount: mocks.saveAccount,
  markAsaasAccountProtected: mocks.markProtected,
  claimReturnRefund: mocks.claimReturnRefund,
  markReturnRefunded: mocks.markReturnRefunded,
  markReturnRefundRefused: mocks.markReturnRefundRefused,
  setPaymentAccountReview: vi.fn<(...input: unknown[]) => Promise<void>>(),
}));

import { createDatabase } from "@sellbridge/database/client";
import type {
  HeldPayment,
  HeldReturnCredit,
  ShipmentPayment,
  SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { formatCents } from "@sellbridge/shared/money";
import {
  AsaasAccountKeyMissingError,
  openAsaasAccount,
  protectAsaasAccount,
} from "./account-opening.ts";
import { closeAsaasChargesBeforeSwitch, openAsaasCharge } from "./charge-opening.ts";
import {
  applyAsaasCharge,
  closeAsaasChargesBesidePaid,
  reconcileAsaasParcel,
} from "./charge-sync.ts";
import type { AsaasContext } from "./context.ts";
import {
  REFUND_AUTHORIZATION_GRACE_IN_MS,
  reportHeldWithoutAccount,
  reportRefundAwaitingAuthorization,
  settleHeldPayment,
} from "./held-money.ts";
import type { AsaasPayment } from "./schemas.ts";

const PAYMENT_ID = "0b8f7a6e-1c2d-4e3f-8a9b-7c6d5e4f3a21";
const SUPPLIER_ID = "5f0c9a3e-6a1f-4d7e-9a43-8b2d1c3e4f50";
const PLATFORM_WALLET = "wallet_sellbridge";
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-10T12:00:00Z");

type Reply = { status: number; body: unknown };
const requests: { method: string; path: string; body: unknown }[] = [];
/** The key each request was sent with, in order. */
const requestKeys: (string | null)[] = [];
let replies: Reply[] = [];

async function fakeAsaas(url: string, init: RequestInit = {}): Promise<Response> {
  const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
  requests.push({ method: init.method ?? "GET", path: new URL(url).pathname, body });
  requestKeys.push(new Headers(init.headers).get("access_token"));
  const reply = replies.shift() ?? { status: 500, body: {} };
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { "content-type": "application/json" },
  });
}

const context: AsaasContext = {
  // Never connected: every database call in these tests is a mock.
  database: createDatabase("postgres://unused:unused@localhost:1/unused"),
  cipher: { encrypt: (value: string) => `enc:${value}`, decrypt: (value: string) => value },
  settings: {
    apiUrl: "https://asaas.test/v3",
    apiKey: "platform-key",
    walletId: PLATFORM_WALLET,
    webhookToken: "t".repeat(40),
  },
  fetchImplementation: fakeAsaas,
};

const account: SupplierPaymentAccount = {
  id: "account-1",
  supplierId: SUPPLIER_ID,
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

function parcel(overrides: Partial<ShipmentPayment> = {}): ShipmentPayment {
  return {
    id: PAYMENT_ID,
    shipmentId: "6a1f4d7e-9a43-4b2d-8c3e-4f505f0c9a3e",
    supplierId: SUPPLIER_ID,
    provider: "asaas",
    status: "approved",
    amountCents: 10_000,
    platformFeeCents: 100,
    payerFeeCents: 0,
    platformFeeBasisPoints: 100,
    preferenceId: "pay_1",
    checkoutUrl: null,
    checkoutExpiresAt: null,
    providerPaymentId: "pay_1",
    paymentMethod: "PIX",
    paidAt: new Date(NOW.getTime() - 20 * DAY_IN_MS),
    providerFeeCents: null,
    checkedAt: null,
    refundReason: null,
    refundRequestedAt: null,
    refundAskedAt: null,
    refundFailedAt: null,
    refundError: null,
    refundHeldAt: null,
    escrowId: "esc_1",
    escrowStatus: "active",
    escrowExpiresAt: new Date(NOW.getTime() + 10 * DAY_IN_MS),
    releaseRequestedAt: null,
    releasedAt: null,
    directToSupplier: false,
    teamDecision: null,
    teamDecisionAt: null,
    teamDecisionByUserId: null,
    providerDeferredSince: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function held(overrides: Partial<HeldPayment> = {}): HeldPayment {
  return {
    payment: parcel(),
    tenantId: "tenant-1",
    orderId: "order-1",
    shipmentStatus: "delivered",
    deliveredAt: new Date(NOW.getTime() - 8 * DAY_IN_MS),
    hasOpenReturnClaim: false,
    returnCredit: null,
    cancelledMaybePosted: false,
    cancelledAfterDelivery: false,
    returnReview: null,
    ...overrides,
  };
}

function charge(overrides: Partial<AsaasPayment> = {}): AsaasPayment {
  return {
    id: "pay_1",
    status: "RECEIVED",
    value: 100,
    billingType: "PIX",
    externalReference: PAYMENT_ID,
    invoiceUrl: "https://asaas.test/i/1",
    split: [{ walletId: PLATFORM_WALLET, fixedValue: 1 }],
    escrow: { id: "esc_1", status: "ACTIVE", expirationDate: "2026-12-20" },
    ...overrides,
  };
}

beforeEach(() => {
  requests.length = 0;
  requestKeys.length = 0;
  replies = [];
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.listCheckouts.mockResolvedValue([
    { preferenceId: "pay_1", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("settleHeldPayment", () => {
  test("releases the money seven days after the delivery, once", async () => {
    mocks.claimRelease.mockResolvedValue(true);
    replies = [{ status: 200, body: charge() }];

    const outcome = await settleHeldPayment(context, { account, held: held(), now: NOW });

    expect(outcome).toEqual({ kind: "released" });
    expect(requests).toEqual([{ method: "POST", path: "/v3/escrow/esc_1/finish", body: null }]);
    expect(requestKeys).toEqual(["platform-key"]);
    expect(mocks.markReleased).toHaveBeenCalledWith(context.database, {
      paymentId: PAYMENT_ID,
      now: NOW,
    });
  });

  test("never asks Asaas when another round already claimed the release", async () => {
    mocks.claimRelease.mockResolvedValue(false);

    const outcome = await settleHeldPayment(context, { account, held: held(), now: NOW });

    expect(outcome).toEqual({ kind: "kept", action: "release" });
    expect(requests).toHaveLength(0);
  });

  test("keeps the money held when the release is not confirmed", async () => {
    mocks.claimRelease.mockResolvedValue(true);
    replies = [{ status: 503, body: {} }];

    const outcome = await settleHeldPayment(context, { account, held: held(), now: NOW });

    expect(outcome).toEqual({ kind: "kept", action: "release" });
    expect(mocks.markReleased).not.toHaveBeenCalled();
  });

  test("refunds the reseller from the held money when the parcel was cancelled", async () => {
    mocks.claimRefund.mockResolvedValue(true);
    replies = [
      { status: 200, body: charge() },
      { status: 200, body: charge({ status: "REFUNDED" }) },
    ];

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ shipmentStatus: "cancelled", deliveredAt: null }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "refund_requested", reason: "cancelled" });
    expect(requests).toEqual([
      { method: "GET", path: "/v3/payments/pay_1", body: null },
      {
        method: "POST",
        path: "/v3/payments/pay_1/refund",
        body: { description: "Pagamento devolvido pelo SellBridge" },
      },
    ]);
  });

  test("does not ask for a refund again right after the first request", async () => {
    const askedAt = new Date(NOW.getTime() - 5 * 60 * 1000);
    const alreadyAsked = parcel({ refundRequestedAt: askedAt, refundReason: "cancelled" });
    mocks.claimRefund.mockResolvedValue(false);
    replies = [{ status: 200, body: charge() }];

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ payment: alreadyAsked, shipmentStatus: "cancelled" }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "kept", action: "refund" });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test.each([
    ["was already made in full in Asaas", [{ status: "DONE", value: 100 }]],
    ["is already on its way in Asaas", [{ status: "PENDING", value: 100 }]],
    ["is listed without its value", [{ status: "DONE" }]],
  ])("never asks for a refund that %s", async (_case, refunds) => {
    replies = [{ status: 200, body: charge({ refunds }) }];

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ shipmentStatus: "cancelled" }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "kept", action: "refund" });
    expect(mocks.claimRefund).not.toHaveBeenCalled();
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test.each([
    ["a part was already given back", null, [{ status: "DONE", value: 60 }], "uma parte dos"],
    [
      "the refund it asked for was denied",
      new Date(NOW.getTime() - 2 * 60 * 60 * 1000),
      [{ status: "CANCELLED", value: 100 }],
      "foi negada ou cancelada",
    ],
  ])("hands the refund to the team when %s", async (_case, refundAskedAt, refunds, words) => {
    mocks.markRefundFailed.mockResolvedValue(true);
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    replies = [{ status: 200, body: charge({ refunds }) }];

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ payment: parcel({ refundAskedAt }), shipmentStatus: "cancelled" }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "refund_refused" });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
    expect(errors).toHaveBeenCalledWith(
      "asaas.refund_refused",
      expect.objectContaining({ reason: expect.stringContaining(words) }),
    );
  });

  test("asks for the refund when only an older one, from before SellBridge asked, was denied", async () => {
    mocks.claimRefund.mockResolvedValue(true);
    const denied = charge({ refunds: [{ status: "CANCELLED", value: 100 }] });
    replies = [
      { status: 200, body: denied },
      { status: 200, body: denied },
    ];

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ shipmentStatus: "cancelled" }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "refund_requested", reason: "cancelled" });
  });

  test("asks the refund again next round when Asaas only asked to wait", async () => {
    mocks.claimRefund.mockResolvedValue(true);
    replies = [
      { status: 200, body: charge() },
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
    vi.spyOn(logger, "warn").mockImplementation(() => {});

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ shipmentStatus: "returned" }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "kept", action: "refund" });
    expect(mocks.markRefundFailed).not.toHaveBeenCalled();
  });

  test("hands a Pix refund Asaas refuses for lack of free balance to the team, with the deadline", async () => {
    mocks.claimRefund.mockResolvedValue(true);
    mocks.markRefundFailed.mockResolvedValue(true);
    // What Asaas answers for a Pix whose fee and split left the account (sandbox, 20/11/2026).
    const refusal = "Não é possível efetuar o estorno pois não há saldo suficiente.";
    replies = [
      { status: 200, body: charge() },
      { status: 400, body: { errors: [{ code: "invalid_action", description: refusal }] } },
    ];
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ shipmentStatus: "returned" }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "refund_refused" });
    expect(mocks.markRefundFailed).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledWith(
      "asaas.refund_refused",
      expect.objectContaining({
        reason: `Devolução manual: o Asaas não devolveu sozinho ${formatCents(10_000)} pagos por Pix. Alguém da equipe devolve ao revendedor pelo Asaas até 20/12/2026; depois disso o valor vai para o fornecedor.`,
        refusal,
        shipmentPaymentId: PAYMENT_ID,
      }),
    );
  });

  test("asks the team to give back the whole charge, the fee the reseller paid on top included", async () => {
    mocks.claimRefund.mockResolvedValue(true);
    mocks.markRefundFailed.mockResolvedValue(true);
    replies = [
      { status: 200, body: charge() },
      { status: 400, body: { errors: [{ code: "invalid_action", description: "Sem saldo." }] } },
    ];
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    await settleHeldPayment(context, {
      account,
      held: held({ payment: parcel({ payerFeeCents: 99 }), shipmentStatus: "returned" }),
      now: NOW,
    });

    expect(errors).toHaveBeenCalledWith(
      "asaas.refund_refused",
      expect.objectContaining({
        reason: expect.stringContaining(`não devolveu sozinho ${formatCents(10_099)} pagos`),
      }),
    );
  });

  test("gives the team the last whole day before Asaas releases the money", async () => {
    mocks.claimRefund.mockResolvedValue(true);
    mocks.markRefundFailed.mockResolvedValue(true);
    replies = [
      { status: 200, body: charge() },
      { status: 400, body: { errors: [{ code: "invalid_action", description: "Sem saldo." }] } },
    ];
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    // Asaas's expirationDate 2026-12-20 is stored as the start of that day in Brasília.
    const payment = parcel({ escrowExpiresAt: new Date("2026-12-20T03:00:00Z") });

    await settleHeldPayment(context, {
      account,
      held: held({ payment, shipmentStatus: "cancelled" }),
      now: NOW,
    });

    expect(errors).toHaveBeenCalledWith(
      "asaas.refund_refused",
      expect.objectContaining({ reason: expect.stringContaining("pelo Asaas até 19/12/2026;") }),
    );
  });

  test("gives the team no date while Asaas reported no guarantee for the payment", async () => {
    mocks.claimRefund.mockResolvedValue(true);
    mocks.markRefundFailed.mockResolvedValue(true);
    replies = [
      { status: 200, body: charge() },
      { status: 400, body: { errors: [{ code: "invalid_action", description: "Sem saldo." }] } },
    ];
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    // A card is held only once Asaas counts it as received, which can be weeks after paying.
    const payment = parcel({ escrowExpiresAt: null, paymentMethod: "CREDIT_CARD" });

    await settleHeldPayment(context, {
      account,
      held: held({ payment, shipmentStatus: "cancelled" }),
      now: NOW,
    });

    expect(errors).toHaveBeenCalledWith(
      "asaas.refund_refused",
      expect.objectContaining({
        reason: `Devolução manual: o Asaas não devolveu sozinho ${formatCents(10_000)} pagos no cartão. Alguém da equipe devolve ao revendedor pelo Asaas; o Asaas ainda não informou até quando guarda o valor.`,
      }),
    );
  });

  test("follows the team's refund for a held payment", async () => {
    mocks.claimRefund.mockResolvedValue(true);
    replies = [
      { status: 200, body: charge() },
      { status: 200, body: charge({ status: "REFUNDED" }) },
    ];

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ payment: parcel({ teamDecision: "refund" }), hasOpenReturnClaim: true }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "refund_requested", reason: "team" });
  });

  test("asks the team to decide while a return claim is open", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ hasOpenReturnClaim: true }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "kept", action: "paused" });
    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_needs_decision",
      expect.objectContaining({ shipmentPaymentId: PAYMENT_ID, problemKey: PAYMENT_ID }),
    );
    expect(requests).toHaveLength(0);
  });

  test("asks the team instead of refunding when the reseller cancelled after acceptance", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await settleHeldPayment(context, {
      account,
      held: held({ shipmentStatus: "cancelled", cancelledMaybePosted: true }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "kept", action: "paused" });
    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_needs_decision",
      expect.objectContaining({ shipmentPaymentId: PAYMENT_ID }),
    );
    expect(mocks.claimRefund).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  test.each([false, true])(
    "asks the team instead of releasing a sale cancelled after the delivery, own account %s",
    async (directToSupplier) => {
      const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
      const payment = directToSupplier
        ? parcel({ directToSupplier, escrowId: null, escrowStatus: null, escrowExpiresAt: null })
        : parcel();

      const outcome = await settleHeldPayment(context, {
        account,
        held: held({ payment, cancelledAfterDelivery: true }),
        now: NOW,
      });

      expect(outcome).toEqual({ kind: "kept", action: "paused" });
      expect(errors).toHaveBeenCalledWith(
        "asaas.held_payment_needs_decision",
        expect.objectContaining({ shipmentPaymentId: PAYMENT_ID }),
      );
      expect(requests).toHaveLength(0);
    },
  );

  test.each([false, true])(
    "releases nothing and calls nobody while a return is under review, own account %s",
    async (directToSupplier) => {
      const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
      const payment = directToSupplier
        ? parcel({ directToSupplier, escrowId: null, escrowStatus: null, escrowExpiresAt: null })
        : parcel();
      const returnReview = { startedAt: new Date(NOW.getTime() - 3 * DAY_IN_MS), endedAt: null };

      const outcome = await settleHeldPayment(context, {
        account,
        held: held({ payment, returnReview }),
        now: NOW,
      });

      expect(outcome).toEqual({ kind: "kept", action: "paused" });
      expect(mocks.claimRelease).not.toHaveBeenCalled();
      expect(mocks.markReleased).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
      expect(requests).toHaveLength(0);
    },
  );

  test("warns the team when Asaas's deadline is near and the return is still under review", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const nearDeadline = parcel({ escrowExpiresAt: new Date(NOW.getTime() + 3 * DAY_IN_MS) });
    const returnReview = { startedAt: new Date(NOW.getTime() - 3 * DAY_IN_MS), endedAt: null };

    await settleHeldPayment(context, {
      account,
      held: held({ payment: nearDeadline, returnReview }),
      now: NOW,
    });

    expect(errors).toHaveBeenCalledWith("asaas.held_payment_needs_decision", expect.anything());
  });

  test("warns the team when Asaas's deadline is near and nothing was delivered", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const nearDeadline = parcel({ escrowExpiresAt: new Date(NOW.getTime() + 3 * DAY_IN_MS) });

    await settleHeldPayment(context, {
      account,
      held: held({ payment: nearDeadline, shipmentStatus: "shipped", deliveredAt: null }),
      now: NOW,
    });

    expect(errors).toHaveBeenCalledWith("asaas.held_payment_needs_decision", expect.anything());
  });
});

function splitCharge(overrides: Partial<AsaasPayment> = {}): AsaasPayment {
  return charge({
    split: [{ id: "split_1", walletId: PLATFORM_WALLET, fixedValue: 1 }],
    ...overrides,
  });
}

describe("settleHeldPayment for a return closed with the supplier owing", () => {
  const CLAIM_ID = "9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f";

  function credit(overrides: Partial<HeldReturnCredit> = {}): HeldReturnCredit {
    return {
      claimId: CLAIM_ID,
      owedCents: 7500,
      refundRequestedAt: null,
      refundRefusedAt: null,
      ...overrides,
    };
  }

  function owing(overrides: Partial<HeldReturnCredit> = {}): HeldPayment {
    return held({
      returnCredit: credit(overrides),
      hasOpenReturnClaim: true,
      deliveredAt: new Date(NOW.getTime() - DAY_IN_MS),
    });
  }

  test("gives the debt back from the held money, with SellBridge's fee in proportion", async () => {
    mocks.claimReturnRefund.mockResolvedValue(true);
    replies = [
      { status: 200, body: splitCharge() },
      { status: 200, body: splitCharge() },
    ];

    const outcome = await settleHeldPayment(context, { account, held: owing(), now: NOW });

    expect(outcome).toEqual({ kind: "return_refunded" });
    expect(requests).toEqual([
      { method: "GET", path: "/v3/payments/pay_1", body: null },
      {
        method: "POST",
        path: "/v3/payments/pay_1/refund",
        body: {
          value: 75,
          description: "Devolução do produto pelo SellBridge",
          splitRefunds: [{ id: "split_1", value: 0.75 }],
        },
      },
    ]);
    expect(requestKeys).toEqual(["supplier-key", "supplier-key"]);
    expect(mocks.markReturnRefunded).toHaveBeenCalledWith(context.database, {
      claimId: CLAIM_ID,
      now: NOW,
    });
    expect(mocks.markReleased).not.toHaveBeenCalled();
  });

  test("does not ask again when Asaas already lists the refund asked before", async () => {
    const askedAt = new Date(NOW.getTime() - 2 * 60 * 60 * 1000);
    replies = [{ status: 200, body: splitCharge({ refunds: [{ status: "PENDING", value: 75 }] }) }];

    const outcome = await settleHeldPayment(context, {
      account,
      held: owing({ refundRequestedAt: askedAt }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "return_refunded" });
    expect(requests).toHaveLength(1);
    expect(mocks.claimReturnRefund).not.toHaveBeenCalled();
    expect(mocks.markReturnRefunded).toHaveBeenCalledOnce();
  });

  test("never asks Asaas when another round already claimed the refund", async () => {
    mocks.claimReturnRefund.mockResolvedValue(false);
    replies = [{ status: 200, body: splitCharge() }];

    const outcome = await settleHeldPayment(context, { account, held: owing(), now: NOW });

    expect(outcome).toEqual({ kind: "kept", action: "return_refund" });
    expect(requests).toHaveLength(1);
  });

  test("keeps the debt when Asaas does not confirm the refund", async () => {
    mocks.claimReturnRefund.mockResolvedValue(true);
    replies = [
      { status: 200, body: splitCharge() },
      { status: 503, body: {} },
    ];

    const outcome = await settleHeldPayment(context, { account, held: owing(), now: NOW });

    expect(outcome).toEqual({ kind: "kept", action: "return_refund" });
    expect(mocks.markReturnRefunded).not.toHaveBeenCalled();
  });

  test("hands the debt to the team when Asaas refuses the refund", async () => {
    mocks.claimReturnRefund.mockResolvedValue(true);
    mocks.markReturnRefundRefused.mockResolvedValue(true);
    replies = [
      { status: 200, body: splitCharge() },
      { status: 400, body: { errors: [{ code: "invalid_action", description: "Sem saldo." }] } },
    ];
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await settleHeldPayment(context, { account, held: owing(), now: NOW });

    expect(outcome).toEqual({ kind: "refund_refused" });
    expect(mocks.markReturnRefunded).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_needs_decision",
      expect.objectContaining({
        reason: expect.stringContaining(`os ${formatCents(7500)} que o fornecedor deve`),
        shipmentPaymentId: PAYMENT_ID,
      }),
    );
  });

  test("gives back the whole payment and tells the team what the supplier still owes", async () => {
    mocks.claimReturnRefund.mockResolvedValue(true);
    replies = [
      { status: 200, body: splitCharge() },
      { status: 200, body: splitCharge({ status: "REFUNDED" }) },
    ];
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await settleHeldPayment(context, {
      account,
      held: owing({ owedCents: 12_500 }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "return_refunded" });
    expect(requests[1]?.body).toEqual({
      value: 100,
      description: "Devolução do produto pelo SellBridge",
      splitRefunds: [{ id: "split_1", value: 1 }],
    });
    expect(errors).toHaveBeenCalledWith(
      "asaas.return_refund_uncovered",
      expect.objectContaining({
        reason: expect.stringContaining(`o fornecedor ainda deve ${formatCents(2500)}`),
        problemKey: CLAIM_ID,
      }),
    );
  });

  test("hands the debt to the team when the charge does not name SellBridge's share", async () => {
    mocks.markReturnRefundRefused.mockResolvedValue(true);
    replies = [{ status: 200, body: charge() }];
    vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await settleHeldPayment(context, { account, held: owing(), now: NOW });

    expect(outcome).toEqual({ kind: "refund_refused" });
    expect(mocks.claimReturnRefund).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
  });

  test("keeps the money held for the team once Asaas refused the refund", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await settleHeldPayment(context, {
      account,
      held: owing({ refundRefusedAt: new Date(NOW.getTime() - DAY_IN_MS) }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "kept", action: "paused" });
    expect(errors).toHaveBeenCalledWith("asaas.held_payment_needs_decision", expect.anything());
    expect(requests).toHaveLength(0);
    expect(mocks.markReleased).not.toHaveBeenCalled();
  });
});

describe("held money the team must see", () => {
  test("asks the team to follow a card dispute", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const disputed = held({ payment: parcel({ status: "charged_back" }) });

    const outcome = await settleHeldPayment(context, { account, held: disputed, now: NOW });

    expect(outcome).toEqual({ kind: "kept", action: "paused" });
    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_needs_decision",
      expect.objectContaining({ problemKey: PAYMENT_ID }),
    );
  });

  test("reports a cancelled parcel whose supplier account cannot be used", () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    reportHeldWithoutAccount(held({ shipmentStatus: "cancelled", deliveredAt: null }), NOW);

    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_needs_decision",
      expect.objectContaining({ problemKey: PAYMENT_ID }),
    );
  });

  test("tells the team a refund waits for authorization in the Asaas panel once the grace is over", () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const askedAt = new Date(NOW.getTime() - REFUND_AUTHORIZATION_GRACE_IN_MS);
    const refunding = held({ payment: parcel({ refundRequestedAt: askedAt }) });

    reportRefundAwaitingAuthorization(refunding, { amountCents: 3_300, now: NOW });

    expect(errors).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_refund_awaiting_authorization",
      expect.objectContaining({
        problemKey: PAYMENT_ID,
        reason: expect.stringMatching(
          /^A devolução de R\$\s33,00 está esperando autorização no painel do Asaas\. .* Aprove até \d{2}\/\d{2}\/\d{4};/u,
        ),
      }),
    );
  });

  test("waits for the grace before telling the team about a refund awaiting authorization", () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const askedAt = new Date(NOW.getTime() - REFUND_AUTHORIZATION_GRACE_IN_MS + 60_000);
    const refunding = held({ payment: parcel({ refundRequestedAt: askedAt }) });

    reportRefundAwaitingAuthorization(refunding, { amountCents: 3_300, now: NOW });

    expect(errors).not.toHaveBeenCalled();
  });

  test("tells the team at once when a refund awaits authorization close to Asaas's deadline", () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const refunding = parcel({
      refundRequestedAt: NOW,
      escrowExpiresAt: new Date(NOW.getTime() + 3 * DAY_IN_MS),
    });

    reportRefundAwaitingAuthorization(held({ payment: refunding }), {
      amountCents: 10_000,
      now: NOW,
    });

    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_refund_awaiting_authorization",
      expect.objectContaining({ problemKey: PAYMENT_ID }),
    );
  });

  test("still warns of Asaas's deadline for a refund awaiting authorization", () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const refunding = parcel({ escrowExpiresAt: new Date(NOW.getTime() + 3 * DAY_IN_MS) });
    const undelivered = held({ payment: refunding, shipmentStatus: "shipped", deliveredAt: null });

    reportRefundAwaitingAuthorization(undelivered, { amountCents: 10_000, now: NOW });

    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_refund_awaiting_authorization",
      expect.objectContaining({ problemKey: PAYMENT_ID }),
    );
    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_needs_decision",
      expect.objectContaining({ reason: expect.stringContaining("prazo de segurança") }),
    );
  });

  test("stays quiet about a parcel only waiting for its release", () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const recent = held({ deliveredAt: new Date(NOW.getTime() - DAY_IN_MS) });

    reportHeldWithoutAccount(recent, NOW);

    expect(errors).not.toHaveBeenCalled();
  });
});

describe("applyAsaasCharge", () => {
  test("records a paid charge and the guarantee holding its money", async () => {
    mocks.findPayment.mockResolvedValue(parcel({ status: "pending", providerPaymentId: null }));
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });

    const result = await applyAsaasCharge(context, { account, charge: charge() });

    expect(result.kind).toBe("applied");
    expect(mocks.apply).toHaveBeenCalledWith(
      context.database,
      expect.objectContaining({
        paymentId: PAYMENT_ID,
        providerPaymentId: "pay_1",
        status: "approved",
      }),
    );
    expect(mocks.saveEscrow).toHaveBeenCalledWith(context.database, {
      paymentId: PAYMENT_ID,
      escrowId: "esc_1",
      escrowStatus: "active",
      escrowExpiresAt: new Date("2026-12-20T03:00:00Z"),
    });
  });

  test("keeps the fee Asaas took from a paid charge, apart from SellBridge's split share", async () => {
    mocks.findPayment.mockResolvedValue(parcel({ status: "pending", providerPaymentId: null }));
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });

    await applyAsaasCharge(context, { account, charge: charge({ netValue: 98.01 }) });

    expect(mocks.saveProviderFee).toHaveBeenCalledWith(context.database, {
      paymentId: PAYMENT_ID,
      feeCents: 199,
    });
  });

  test("keeps no Asaas fee for a charge that is not paid yet", async () => {
    mocks.findPayment.mockResolvedValue(parcel({ status: "pending", providerPaymentId: null }));
    mocks.apply.mockResolvedValue({
      kind: "applied",
      payment: parcel({ status: "pending", paidAt: null }),
    });

    await applyAsaasCharge(context, {
      account,
      charge: charge({ status: "PENDING", netValue: 98.01, escrow: null }),
    });

    expect(mocks.saveProviderFee).not.toHaveBeenCalled();
  });

  test("never replaces an Asaas fee already kept for the parcel", async () => {
    mocks.findPayment.mockResolvedValue(parcel());
    mocks.apply.mockResolvedValue({
      kind: "unchanged",
      payment: parcel({ providerFeeCents: 199 }),
    });

    await applyAsaasCharge(context, { account, charge: charge({ netValue: 97.5 }) });

    expect(mocks.saveProviderFee).not.toHaveBeenCalled();
  });

  test("records a payment confirmed today at the moment SellBridge sees it, late evening included", async () => {
    // 23:00 on 07/12 in São Paulo, the day Asaas reports the money came in.
    const lateEvening = new Date("2026-12-08T02:00:00Z");
    vi.useFakeTimers({ now: lateEvening });
    mocks.findPayment.mockResolvedValue(parcel({ status: "pending", providerPaymentId: null }));
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });

    await applyAsaasCharge(context, { account, charge: charge({ confirmedDate: "2026-12-07" }) });

    vi.useRealTimers();
    expect(mocks.apply).toHaveBeenCalledWith(
      context.database,
      expect.objectContaining({ approvedAt: lateEvening }),
    );
  });

  test("records a payment confirmed on an earlier day at the last moment of that day in São Paulo", async () => {
    vi.useFakeTimers({ now: NOW });
    mocks.findPayment.mockResolvedValue(parcel({ status: "pending", providerPaymentId: null }));
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });

    await applyAsaasCharge(context, { account, charge: charge({ confirmedDate: "2026-12-08" }) });

    vi.useRealTimers();
    expect(mocks.apply).toHaveBeenCalledWith(
      context.database,
      expect.objectContaining({ approvedAt: new Date("2026-12-09T02:59:59.999Z") }),
    );
  });

  test("refuses a charge whose payment date cannot be read, without recording it", async () => {
    mocks.findPayment.mockResolvedValue(parcel({ status: "pending", providerPaymentId: null }));

    const result = applyAsaasCharge(context, {
      account,
      charge: charge({ confirmedDate: "08/12/2026" }),
    });

    await expect(result).rejects.toThrow('invalid payment date "08/12/2026"');
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  test("ignores a charge SellBridge did not open for the parcel", async () => {
    mocks.findPayment.mockResolvedValue(parcel());

    const result = await applyAsaasCharge(context, {
      account,
      charge: charge({ id: "pay_other" }),
    });

    expect(result).toEqual({ kind: "ignored", reason: "outside_checkout" });
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  test("ignores a charge without SellBridge's fee in the split", async () => {
    mocks.findPayment.mockResolvedValue(parcel());

    const result = await applyAsaasCharge(context, { account, charge: charge({ split: [] }) });

    expect(result).toEqual({ kind: "ignored", reason: "fee_mismatch" });
  });

  test("ignores a charge of another supplier", async () => {
    mocks.findPayment.mockResolvedValue(parcel({ supplierId: "someone-else" }));

    const result = await applyAsaasCharge(context, { account, charge: charge() });

    expect(result).toEqual({ kind: "ignored", reason: "unknown_payment" });
  });

  test("settles a charge asking the products plus the fee the reseller paid on top", async () => {
    mocks.findPayment.mockResolvedValue(parcel());
    mocks.listCheckouts.mockResolvedValue([
      { preferenceId: "pay_1", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 253 },
    ]);
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });

    const result = await applyAsaasCharge(context, { account, charge: charge({ value: 102.53 }) });

    expect(result.kind).toBe("applied");
    expect(mocks.apply).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        charged: { amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 253 },
      }),
    );
  });

  test("refuses a charge asking only the products when the checkout added the payer's fee", async () => {
    mocks.findPayment.mockResolvedValue(parcel());
    mocks.listCheckouts.mockResolvedValue([
      { preferenceId: "pay_1", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 253 },
    ]);
    vi.spyOn(logger, "error").mockImplementation(() => {});

    const result = await applyAsaasCharge(context, { account, charge: charge({ value: 100 }) });

    expect(result).toEqual({ kind: "ignored", reason: "amount_mismatch" });
  });

  test("hands the team a paid charge that does not ask what SellBridge opened", async () => {
    mocks.findPayment.mockResolvedValue(parcel());
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const result = await applyAsaasCharge(context, { account, charge: charge({ value: 150 }) });

    expect(result).toEqual({ kind: "ignored", reason: "amount_mismatch" });
    expect(errors).toHaveBeenCalledWith(
      "asaas.paid_charge_refused",
      expect.objectContaining({ problemKey: "pay_1", shipmentPaymentId: PAYMENT_ID }),
    );
  });

  test("warns the team when the guarantee ends early without SellBridge", async () => {
    vi.useFakeTimers({ now: NOW });
    mocks.findPayment.mockResolvedValue(parcel());
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const ended = charge({ escrow: { id: "esc_1", status: "DONE", expirationDate: "2026-12-20" } });

    await applyAsaasCharge(context, { account, charge: ended });

    expect(errors).toHaveBeenCalledWith(
      "asaas.escrow_ended_unexpectedly",
      expect.objectContaining({ problemKey: "esc_1", shipmentPaymentId: PAYMENT_ID }),
    );
    expect(mocks.markReleased).toHaveBeenCalled();
    vi.useRealTimers();
  });

  test("records without alarm a guarantee SellBridge asked to end", async () => {
    vi.useFakeTimers({ now: NOW });
    const asked = parcel({ releaseRequestedAt: new Date(NOW.getTime() - 60_000) });
    mocks.findPayment.mockResolvedValue(asked);
    mocks.apply.mockResolvedValue({ kind: "applied", payment: asked });
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});
    const ended = charge({ escrow: { id: "esc_1", status: "DONE", expirationDate: "2026-12-20" } });

    await applyAsaasCharge(context, { account, charge: ended });

    expect(errors).not.toHaveBeenCalled();
    expect(mocks.markReleased).toHaveBeenCalled();
    vi.useRealTimers();
  });

  test("does not count a guarantee ended by a refund as money released", async () => {
    mocks.findPayment.mockResolvedValue(parcel());
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });
    const refunding = charge({
      status: "REFUND_IN_PROGRESS",
      escrow: {
        id: "esc_1",
        status: "DONE",
        expirationDate: "2026-12-20",
        finishReason: "PAYMENT_REFUNDED",
      },
    });

    await applyAsaasCharge(context, { account, charge: refunding });

    expect(mocks.markReleased).not.toHaveBeenCalled();
  });

  test("reports a second paid charge as a duplicate on Problemas", async () => {
    mocks.findPayment.mockResolvedValue(parcel());
    mocks.listCheckouts.mockResolvedValue([
      { preferenceId: "pay_1", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
      { preferenceId: "pay_2", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
    ]);
    mocks.apply.mockResolvedValue({ kind: "duplicate", payment: parcel() });
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const result = await applyAsaasCharge(context, { account, charge: charge({ id: "pay_2" }) });

    expect(result).toEqual({ kind: "ignored", reason: "duplicate" });
    expect(errors).toHaveBeenCalledWith(
      "asaas.duplicate_payment",
      expect.objectContaining({ duplicatePaymentId: "pay_2", recordedPaymentId: "pay_1" }),
    );
  });

  test("asks the team to give back the second charge when the first was refunded", async () => {
    mocks.findPayment.mockResolvedValue(parcel({ status: "refunded" }));
    mocks.listCheckouts.mockResolvedValue([
      { preferenceId: "pay_2", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
    ]);
    mocks.apply.mockResolvedValue({
      kind: "duplicate",
      payment: parcel({ status: "refunded" }),
    });
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    await applyAsaasCharge(context, { account, charge: charge({ id: "pay_2" }) });

    expect(errors).toHaveBeenCalledWith(
      "asaas.duplicate_payment",
      expect.objectContaining({
        reason: expect.stringContaining("Devolva este segundo pagamento") as unknown,
      }),
    );
  });

  // Regression: a second charge left the parcel unchanged but still wrote its own guarantee and
  // fee over the ones of the charge the parcel was paid with.
  test("keeps the guarantee and fee of the parcel's own charge when another charge is read", async () => {
    mocks.findPayment.mockResolvedValue(parcel());
    mocks.listCheckouts.mockResolvedValue([
      { preferenceId: "pay_1", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
      { preferenceId: "pay_2", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
    ]);
    mocks.apply.mockResolvedValue({ kind: "unchanged", payment: parcel() });
    const other = charge({
      id: "pay_2",
      status: "REFUNDED",
      netValue: 98.01,
      escrow: {
        id: "esc_2",
        status: "DONE",
        expirationDate: "2026-12-20",
        finishReason: "PAYMENT_REFUNDED",
      },
    });

    await applyAsaasCharge(context, { account, charge: other });

    expect(mocks.saveEscrow).not.toHaveBeenCalled();
    expect(mocks.saveProviderFee).not.toHaveBeenCalled();
    expect(mocks.markReleased).not.toHaveBeenCalled();
  });
});

describe("openAsaasCharge", () => {
  const payer = { tenantId: "tenant-1", name: "Revenda Teste", cpfCnpj: "12345678901" };
  const opening = {
    account,
    payment: parcel({ status: "pending", providerPaymentId: null, preferenceId: null }),
    payer,
    payMethod: "PIX" as const,
    description: "Pedido 1",
    successUrl: "https://sellbridge.test/pedidos/1",
    now: NOW,
  };

  test("reuses the parcel's unpaid charge instead of opening a second one", async () => {
    replies = [
      {
        status: 200,
        body: { hasMore: false, data: [charge({ status: "PENDING", escrow: null })] },
      },
    ];

    const result = await openAsaasCharge(context, opening);

    expect(result).toEqual({
      kind: "opened",
      checkoutUrl: "https://asaas.test/i/1",
      chargeId: "pay_1",
      dueDate: null,
    });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test("replaces the open Pix charge with a card one when the reseller switches to card", async () => {
    replies = [
      {
        status: 200,
        body: { hasMore: false, data: [charge({ status: "PENDING", escrow: null })] },
      },
      { status: 200, body: { deleted: true, id: "pay_1" } },
      { status: 200, body: { data: [{ id: "cus_1" }] } },
      {
        status: 200,
        body: charge({
          id: "pay_new",
          status: "PENDING",
          escrow: null,
          billingType: "CREDIT_CARD",
        }),
      },
    ];

    await openAsaasCharge(context, { ...opening, payMethod: "CREDIT_CARD" });

    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_1",
      "GET /v3/customers",
      "POST /v3/payments",
    ]);
    expect(requests.at(-1)?.body).toMatchObject({ billingType: "CREDIT_CARD" });
  });

  test("replaces an open charge that no longer asks what the parcel asks", async () => {
    replies = [
      {
        status: 200,
        body: { hasMore: false, data: [charge({ status: "PENDING", escrow: null, value: 150 })] },
      },
      { status: 200, body: { deleted: true, id: "pay_1" } },
      { status: 200, body: { data: [{ id: "cus_1" }] } },
      { status: 200, body: charge({ id: "pay_new", status: "PENDING", escrow: null }) },
    ];

    await openAsaasCharge(context, opening);

    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_1",
      "GET /v3/customers",
      "POST /v3/payments",
    ]);
  });

  test("replaces an open charge that came without a payment page", async () => {
    replies = [
      {
        status: 200,
        body: {
          hasMore: false,
          data: [charge({ status: "PENDING", escrow: null, invoiceUrl: null })],
        },
      },
      { status: 200, body: { deleted: true, id: "pay_1" } },
      { status: 200, body: { data: [{ id: "cus_1" }] } },
      { status: 200, body: charge({ id: "pay_new", status: "PENDING", escrow: null }) },
    ];

    const result = await openAsaasCharge(context, opening);

    expect(result).toEqual({
      kind: "opened",
      checkoutUrl: "https://asaas.test/i/1",
      chargeId: "pay_new",
      dueDate: null,
    });
    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_1",
      "GET /v3/customers",
      "POST /v3/payments",
    ]);
  });

  test("never saves an empty payment page for a new charge", async () => {
    replies = [
      { status: 200, body: { hasMore: false, data: [] } },
      { status: 200, body: { data: [{ id: "cus_1" }] } },
      {
        status: 200,
        body: charge({ id: "pay_new", status: "PENDING", escrow: null, invoiceUrl: null }),
      },
    ];

    await expect(openAsaasCharge(context, opening)).rejects.toThrow("without a payment page");
    expect(mocks.savePreference).not.toHaveBeenCalled();
  });

  test("records a paid charge it finds instead of opening another", async () => {
    replies = [{ status: 200, body: { hasMore: false, data: [charge()] } }];
    mocks.findPayment.mockResolvedValue(opening.payment);
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });

    const result = await openAsaasCharge(context, opening);

    expect(result).toEqual({ kind: "already_paid" });
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(0);
  });

  test("removes the parcel's open charges when one of them is already paid", async () => {
    replies = [
      {
        status: 200,
        body: {
          hasMore: false,
          data: [charge(), charge({ id: "pay_2", status: "PENDING", escrow: null })],
        },
      },
      { status: 200, body: { deleted: true, id: "pay_2" } },
    ];
    mocks.findPayment.mockResolvedValueOnce(opening.payment).mockResolvedValue(parcel());
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });

    const result = await openAsaasCharge(context, opening);

    expect(result).toEqual({ kind: "already_paid" });
    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_2",
    ]);
  });

  test("keeps the open charge when a receipt outside Asaas is refused", async () => {
    refusedReceiptBesideOpenCharge();
    mocks.findPayment.mockResolvedValueOnce(opening.payment);

    const result = await openAsaasCharge(context, opening);

    expect(result).toEqual({ kind: "already_paid" });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test("removes an overdue charge before opening the new one", async () => {
    replies = [
      {
        status: 200,
        body: { hasMore: false, data: [charge({ id: "pay_old", status: "OVERDUE" })] },
      },
      { status: 200, body: { deleted: true, id: "pay_old" } },
      { status: 200, body: { data: [{ id: "cus_1" }] } },
      { status: 200, body: charge({ id: "pay_new", status: "PENDING", escrow: null }) },
    ];

    await openAsaasCharge(context, opening);

    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_old",
      "GET /v3/customers",
      "POST /v3/payments",
    ]);
    expect(requests.at(-1)?.body).toMatchObject({
      externalReference: PAYMENT_ID,
      split: [{ walletId: PLATFORM_WALLET, fixedValue: 1 }],
    });
  });

  test("frees the parcel when Asaas refuses the charge", async () => {
    replies = [
      { status: 200, body: { hasMore: false, data: [] } },
      { status: 200, body: { data: [{ id: "cus_1" }] } },
      { status: 400, body: { errors: [{ code: "invalid_customer" }] } },
    ];

    await expect(openAsaasCharge(context, opening)).rejects.toThrow("Asaas answered 400");
    expect(mocks.releaseReservation).toHaveBeenCalledWith(context.database, PAYMENT_ID);
  });

  test("frees the parcel when listing its charges fails before any creation", async () => {
    replies = [{ status: 503, body: {} }];

    await expect(openAsaasCharge(context, opening)).rejects.toThrow("Asaas answered 503");
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(0);
    expect(mocks.releaseReservation).toHaveBeenCalledWith(context.database, PAYMENT_ID);
  });

  test("keeps the parcel reserved when the charge's outcome is unknown", async () => {
    replies = [
      { status: 200, body: { hasMore: false, data: [] } },
      { status: 200, body: { data: [{ id: "cus_1" }] } },
      { status: 502, body: {} },
    ];

    await expect(openAsaasCharge(context, opening)).rejects.toThrow("Asaas answered 502");
    expect(mocks.releaseReservation).not.toHaveBeenCalled();
  });
});

/** An unpaid parcel whose Asaas list holds a receipt the parcel refuses and an open charge. */
function refusedReceiptBesideOpenCharge(): ShipmentPayment {
  const unpaid = parcel({ status: "pending", paidAt: null, directToSupplier: true });
  mocks.findPayment.mockResolvedValue(unpaid);
  mocks.listCheckouts.mockResolvedValue([
    { preferenceId: "pay_1", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
    { preferenceId: "pay_2", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
  ]);
  mocks.apply.mockResolvedValue({ kind: "applied", payment: unpaid });
  replies = [
    {
      status: 200,
      body: {
        hasMore: false,
        data: [charge({ status: "RECEIVED_IN_CASH" }), charge({ id: "pay_2", status: "PENDING" })],
      },
    },
    { status: 200, body: { deleted: true, id: "pay_2" } },
  ];
  return unpaid;
}

describe("closing a paid parcel's other charges", () => {
  const paidAndOpen = {
    status: 200,
    body: {
      hasMore: false,
      data: [charge(), charge({ id: "pay_2", status: "OVERDUE", escrow: null })],
    },
  };

  beforeEach(() => {
    mocks.findPayment.mockResolvedValue(parcel());
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });
  });

  test("removes the open charges before a switch when one is already paid", async () => {
    replies = [paidAndOpen, { status: 200, body: { deleted: true, id: "pay_2" } }];

    const result = await closeAsaasChargesBeforeSwitch(context, {
      account,
      payment: parcel(),
      reason: "switch",
    });

    expect(result).toBe("paid");
    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_2",
    ]);
  });

  test("removes the open charges when reconciling a paid parcel", async () => {
    replies = [paidAndOpen, { status: 200, body: { deleted: true, id: "pay_2" } }];

    await reconcileAsaasParcel(context, { account, payment: parcel() });

    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_2",
    ]);
  });

  test("keeps the open charge of a parcel nobody paid yet", async () => {
    replies = [
      {
        status: 200,
        body: { hasMore: false, data: [charge({ status: "PENDING", escrow: null })] },
      },
    ];

    await reconcileAsaasParcel(context, { account, payment: parcel({ status: "pending" }) });

    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test("keeps the legitimate open charge when a receipt outside Asaas is rejected", async () => {
    const unpaid = parcel({ status: "pending", paidAt: null, directToSupplier: true });
    mocks.findPayment.mockResolvedValue(unpaid);
    mocks.listCheckouts.mockResolvedValue([
      { preferenceId: "pay_1", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
      { preferenceId: "pay_2", amountCents: 10_000, platformFeeCents: 100, payerFeeCents: 0 },
    ]);
    mocks.apply.mockResolvedValue({ kind: "applied", payment: unpaid });
    replies = [
      {
        status: 200,
        body: {
          hasMore: false,
          data: [
            charge({ status: "RECEIVED_IN_CASH" }),
            charge({ id: "pay_2", status: "PENDING" }),
          ],
        },
      },
      { status: 200, body: { deleted: true, id: "pay_2" } },
    ];

    await reconcileAsaasParcel(context, { account, payment: unpaid });

    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test("keeps the open charge on a switch after a refused receipt", async () => {
    const unpaid = refusedReceiptBesideOpenCharge();

    const result = await closeAsaasChargesBeforeSwitch(context, {
      account,
      payment: unpaid,
      reason: "switch",
    });

    expect(result).toBe("paid");
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test("removes the open charges of an order that may no longer be paid after a refused receipt", async () => {
    const unpaid = refusedReceiptBesideOpenCharge();

    await closeAsaasChargesBeforeSwitch(context, {
      account,
      payment: unpaid,
      reason: "order_unpayable",
    });

    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_2",
    ]);
  });

  test("fails when Asaas does not confirm a removal", async () => {
    replies = [paidAndOpen, { status: 200, body: { deleted: false, id: "pay_2" } }];

    await expect(
      closeAsaasChargesBesidePaid(context, { account, payment: parcel() }),
    ).rejects.toThrow("Asaas did not confirm charge removal");
  });

  test("continues closing other charges if a parallel attempt already removed one", async () => {
    replies = [
      {
        status: 200,
        body: {
          hasMore: false,
          data: [
            charge(),
            charge({ id: "pay_2", status: "OVERDUE" }),
            charge({ id: "pay_3", status: "PENDING" }),
          ],
        },
      },
      { status: 404, body: {} },
      { status: 200, body: { deleted: true, id: "pay_3" } },
    ];

    await closeAsaasChargesBesidePaid(context, { account, payment: parcel() });

    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_2",
      "DELETE /v3/payments/pay_3",
    ]);
  });

  test("removes the open charges after a notice that one was paid", async () => {
    replies = [paidAndOpen, { status: 200, body: { deleted: true, id: "pay_2" } }];

    await closeAsaasChargesBesidePaid(context, { account, payment: parcel() });

    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v3/payments",
      "DELETE /v3/payments/pay_2",
    ]);
  });
});

describe("openAsaasAccount", () => {
  const opening = {
    supplierId: SUPPLIER_ID,
    userId: "user-1",
    data: {
      name: "Fornecedor",
      email: "f@fornecedor.test",
      cpfCnpj: "11222333000181",
      birthDate: null,
      companyType: "LIMITED",
      mobilePhone: "11987654321",
      address: "Rua A",
      addressNumber: "1",
      complement: null,
      province: "Centro",
      postalCode: "01001000",
      incomeValueCents: 1_000_000,
    },
    webhookUrl: "https://sellbridge.test/api/webhooks/asaas",
    noticeEmail: "time@sellbridge.test",
  };

  test("keeps the new account's key encrypted and turns its protection on", async () => {
    replies = [
      { status: 200, body: { id: "acc_1", walletId: "wallet_1", apiKey: "new-key" } },
      { status: 200, body: { enabled: true, daysToExpire: 30, isFeePayer: true } },
    ];
    mocks.saveAccount.mockResolvedValue(account);

    const result = await openAsaasAccount(context, opening);

    expect(result.protectedNow).toBe(true);
    expect(mocks.saveAccount).toHaveBeenCalledWith(
      context.database,
      expect.objectContaining({ walletId: "wallet_1", apiKeyEnc: "enc:new-key" }),
    );
    expect(requests[1]).toEqual({
      method: "POST",
      path: "/v3/accounts/acc_1/escrow",
      body: { enabled: true, daysToExpire: 30, isFeePayer: true },
    });
  });

  test("keeps the account out of service when its protection fails", async () => {
    replies = [
      { status: 200, body: { id: "acc_1", walletId: "wallet_1", apiKey: "new-key" } },
      { status: 400, body: { errors: [{ code: "escrow_unavailable" }] } },
    ];
    mocks.saveAccount.mockResolvedValue(account);
    vi.spyOn(logger, "error").mockImplementation(() => {});

    const result = await openAsaasAccount(context, opening);

    expect(result.protectedNow).toBe(false);
    expect(mocks.markError).toHaveBeenCalledWith(context.database, {
      accountId: account.id,
      lastError: "protection_missing",
      refreshTokenEnc: null,
    });
  });

  test("keeps an account without its Asaas id out of service, without calling Asaas", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => {});

    const result = await protectAsaasAccount(context, { ...account, providerAccountId: null });

    expect(result).toBe(false);
    expect(requests).toHaveLength(0);
    expect(mocks.markError).toHaveBeenCalledWith(context.database, {
      accountId: account.id,
      lastError: "protection_missing",
      refreshTokenEnc: null,
    });
  });

  test("refuses an account Asaas opened without returning its key", async () => {
    replies = [{ status: 200, body: { id: "acc_1", walletId: "wallet_1" } }];
    vi.spyOn(logger, "error").mockImplementation(() => {});

    await expect(openAsaasAccount(context, opening)).rejects.toBeInstanceOf(
      AsaasAccountKeyMissingError,
    );
    expect(mocks.saveAccount).not.toHaveBeenCalled();
  });
});

describe("a supplier's own Asaas account", () => {
  const ownAccount: SupplierPaymentAccount = {
    ...account,
    ownAccount: true,
    accessTokenEnc: "own-key",
    providerAccountId: null,
    walletId: "wallet_own",
  };
  const direct = {
    directToSupplier: true,
    escrowId: null,
    escrowStatus: null,
    escrowExpiresAt: null,
  };

  test("opens the charge in the supplier's own account, with SellBridge's fee and no return link", async () => {
    replies = [
      { status: 200, body: { hasMore: false, data: [] } },
      { status: 200, body: { data: [{ id: "cus_1" }] } },
      { status: 200, body: charge({ id: "pay_new", status: "PENDING", escrow: null }) },
    ];

    await openAsaasCharge(context, {
      account: ownAccount,
      payment: parcel({ status: "pending", providerPaymentId: null, preferenceId: null }),
      payer: { tenantId: "tenant-1", name: "Revenda Teste", cpfCnpj: "12345678901" },
      payMethod: "PIX",
      description: "Pedido 1",
      successUrl: "https://sellbridge.test/pedidos/1",
      now: NOW,
    });

    expect(requestKeys).toEqual(["own-key", "own-key", "own-key"]);
    expect(requests.at(-1)?.body).toMatchObject({
      split: [{ walletId: PLATFORM_WALLET, fixedValue: 1 }],
    });
    expect(requests.at(-1)?.body).not.toHaveProperty("callback");
    expect(mocks.savePreference).toHaveBeenCalledWith(
      context.database,
      expect.objectContaining({ preferenceId: "pay_new", directToSupplier: true }),
    );
  });

  test("keeps the return link for a subaccount's charge", async () => {
    replies = [
      { status: 200, body: { hasMore: false, data: [] } },
      { status: 200, body: { data: [{ id: "cus_1" }] } },
      { status: 200, body: charge({ id: "pay_new", status: "PENDING" }) },
    ];

    await openAsaasCharge(context, {
      account,
      payment: parcel({ status: "pending", providerPaymentId: null, preferenceId: null }),
      payer: { tenantId: "tenant-1", name: "Revenda Teste", cpfCnpj: "12345678901" },
      payMethod: "PIX",
      description: "Pedido 1",
      successUrl: "https://sellbridge.test/pedidos/1",
      now: NOW,
    });

    expect(requests.at(-1)?.body).toMatchObject({
      callback: { successUrl: "https://sellbridge.test/pedidos/1" },
    });
    expect(mocks.savePreference).toHaveBeenCalledWith(
      context.database,
      expect.objectContaining({ directToSupplier: false }),
    );
  });

  test("records a paid charge of the own account without waiting for a guarantee", async () => {
    mocks.findPayment.mockResolvedValue(parcel(direct));
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel(direct) });

    const result = await applyAsaasCharge(context, {
      account: ownAccount,
      charge: charge({ escrow: null }),
    });

    expect(result.kind).toBe("applied");
    expect(mocks.saveEscrow).not.toHaveBeenCalled();
  });

  test("does not take a charge the supplier marked as received in cash as the parcel paid", async () => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    mocks.findPayment.mockResolvedValue(parcel(direct));

    const result = await applyAsaasCharge(context, {
      account: ownAccount,
      charge: charge({ status: "RECEIVED_IN_CASH", escrow: null }),
    });

    expect(result).toEqual({ kind: "ignored", reason: "settled_outside_asaas" });
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      "asaas.paid_charge_refused",
      expect.objectContaining({ problemKey: "pay_1", refusal: "settled_outside_asaas" }),
    );
  });

  test("does not take a paid charge whose SellBridge share was cancelled as the parcel paid", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    mocks.findPayment.mockResolvedValue(parcel(direct));

    const result = await applyAsaasCharge(context, {
      account: ownAccount,
      charge: charge({
        escrow: null,
        split: [{ walletId: PLATFORM_WALLET, fixedValue: 1, status: "CANCELLED" }],
      }),
    });

    expect(result).toEqual({ kind: "ignored", reason: "fee_split_undone" });
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  test("takes a paid charge whose SellBridge share is still awaiting credit", async () => {
    mocks.findPayment.mockResolvedValue(parcel(direct));
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel(direct) });

    const result = await applyAsaasCharge(context, {
      account: ownAccount,
      charge: charge({
        escrow: null,
        split: [{ walletId: PLATFORM_WALLET, fixedValue: 1, status: "AWAITING_CREDIT" }],
      }),
    });

    expect(result.kind).toBe("applied");
  });

  test("stops watching a direct payment seven days after the delivery, without calling Asaas", async () => {
    const outcome = await settleHeldPayment(context, {
      account: ownAccount,
      held: held({ payment: parcel(direct) }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "released" });
    expect(requests).toHaveLength(0);
    expect(mocks.markReleased).toHaveBeenCalledWith(context.database, {
      paymentId: PAYMENT_ID,
      now: NOW,
    });
  });

  test("asks the team to settle a return's debt on a direct payment instead of letting it go", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await settleHeldPayment(context, {
      account: ownAccount,
      held: held({
        payment: parcel(direct),
        returnCredit: {
          claimId: "9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
          owedCents: 7500,
          refundRequestedAt: null,
          refundRefusedAt: null,
        },
        hasOpenReturnClaim: true,
      }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "kept", action: "paused" });
    expect(mocks.markReleased).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledWith(
      "asaas.held_payment_needs_decision",
      expect.objectContaining({
        reason: expect.stringContaining("o pagamento foi direto para a conta do fornecedor"),
      }),
    );
  });

  test("keeps watching a direct payment until seven days after the delivery", async () => {
    const outcome = await settleHeldPayment(context, {
      account: ownAccount,
      held: held({ payment: parcel(direct), deliveredAt: new Date(NOW.getTime() - DAY_IN_MS) }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "kept", action: "wait" });
    expect(mocks.markReleased).not.toHaveBeenCalled();
  });

  test("refunds a cancelled direct payment with the supplier's own key", async () => {
    mocks.claimRefund.mockResolvedValue(true);
    replies = [
      { status: 200, body: charge() },
      { status: 200, body: charge({ status: "REFUNDED", escrow: null }) },
    ];

    const outcome = await settleHeldPayment(context, {
      account: ownAccount,
      held: held({ payment: parcel(direct), shipmentStatus: "cancelled", deliveredAt: null }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "refund_requested", reason: "cancelled" });
    expect(new Set(requestKeys)).toEqual(new Set(["own-key"]));
  });

  test("hands the team a refused refund of a direct payment, saying the money was never held", async () => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    mocks.claimRefund.mockResolvedValue(true);
    mocks.markRefundFailed.mockResolvedValue(true);
    replies = [
      { status: 200, body: charge() },
      {
        status: 400,
        body: { errors: [{ code: "invalid_action", description: "Saldo insuficiente." }] },
      },
    ];

    const outcome = await settleHeldPayment(context, {
      account: ownAccount,
      held: held({ payment: parcel(direct), shipmentStatus: "cancelled", deliveredAt: null }),
      now: NOW,
    });

    expect(outcome).toEqual({ kind: "refund_refused" });
    expect(error).toHaveBeenCalledWith(
      "asaas.refund_refused",
      expect.objectContaining({ reason: expect.stringContaining("não ficou guardado") }),
    );
  });

  test("marks the own account in error when Asaas refuses the supplier's key", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    mocks.claimRefund.mockResolvedValue(true);
    replies = [
      { status: 200, body: charge() },
      { status: 401, body: {} },
    ];

    await settleHeldPayment(context, {
      account: ownAccount,
      held: held({ payment: parcel(direct), shipmentStatus: "cancelled", deliveredAt: null }),
      now: NOW,
    }).catch(() => undefined);

    expect(mocks.markError).toHaveBeenCalled();
  });

  test("still records a charge received in cash on a subaccount SellBridge holds", async () => {
    mocks.findPayment.mockResolvedValue(parcel({ status: "pending", providerPaymentId: null }));
    mocks.apply.mockResolvedValue({ kind: "applied", payment: parcel() });

    const result = await applyAsaasCharge(context, {
      account,
      charge: charge({ status: "RECEIVED_IN_CASH" }),
    });

    expect(result.kind).toBe("applied");
  });
});
