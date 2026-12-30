import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findAccount: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  listHeld: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
  listOpen: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
  listUnpayable: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
  closeCharges: vi.fn<(...input: unknown[]) => Promise<"paid" | "closed">>(),
  closeBesidePaid: vi.fn<(...input: unknown[]) => Promise<void>>(),
  closeCheckout: vi.fn<(...input: unknown[]) => Promise<void>>(),
  markChecked: vi.fn<(...input: unknown[]) => Promise<void>>(),
  reconcile: vi.fn<(...input: unknown[]) => Promise<void>>(),
  settle: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  sync: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  reportWithoutAccount: vi.fn<(...input: unknown[]) => void>(),
  reportAwaitingAuthorization: vi.fn<(...input: unknown[]) => void>(),
  markDeferred: vi.fn<(...input: unknown[]) => Promise<Date>>(),
  clearDeferral: vi.fn<(...input: unknown[]) => Promise<void>>(),
  listLate: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
  noticeApproval: vi.fn<(...input: unknown[]) => Promise<void>>(),
  settleLate: vi.fn<(...input: unknown[]) => Promise<void>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  findSupplierPaymentAccount: mocks.findAccount,
  listHeldPayments: mocks.listHeld,
  listLateParcels: mocks.listLate,
  noticeRefundApproval: mocks.noticeApproval,
  listShipmentPaymentsToReconcile: mocks.listOpen,
  listOpenCheckoutsOnUnpayableParcels: mocks.listUnpayable,
  closeShipmentCheckout: mocks.closeCheckout,
  markShipmentPaymentChecked: mocks.markChecked,
  markShipmentPaymentDeferred: mocks.markDeferred,
  clearShipmentPaymentDeferral: mocks.clearDeferral,
  listShipmentPaymentRefundCandidates: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
}));
vi.mock("@sellbridge/payments/asaas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/payments/asaas")>()),
  reconcileAsaasParcel: mocks.reconcile,
  closeAsaasChargesBeforeSwitch: mocks.closeCharges,
  closeAsaasChargesBesidePaid: mocks.closeBesidePaid,
  settleHeldPayment: mocks.settle,
  syncAsaasCharge: mocks.sync,
  reportHeldWithoutAccount: mocks.reportWithoutAccount,
  reportRefundAwaitingAuthorization: mocks.reportAwaitingAuthorization,
}));

import { createDatabase } from "@sellbridge/database/client";
import { AsaasError } from "@sellbridge/payments/asaas";
import { problemsLoggedBy } from "@sellbridge/shared/problem-capture-testing";
import { createAsaasPaymentProcessor } from "./asaas-payments.ts";

// Never connected: every database call in these tests is a mock.
const database = createDatabase("postgres://unused:unused@localhost:1/unused");
const cipher = { encrypt: (value: string) => value, decrypt: (value: string) => value };
const settings = {
  apiUrl: "https://asaas.test/v3",
  apiKey: "platform-key",
  walletId: "wallet_sellbridge",
  webhookToken: "t".repeat(40),
};
const NOW = new Date("2026-12-10T12:00:00Z");
const account = { id: "account-1", supplierId: "supplier-1", status: "connected" };

function heldPayment(id: string, status = "approved", checkoutExpiresAt: Date | null = null) {
  return {
    payment: {
      id,
      supplierId: "supplier-1",
      providerPaymentId: `pay_${id}`,
      status,
      amountCents: 10_000,
      checkoutExpiresAt,
    },
    tenantId: "tenant-1",
    orderId: "order-1",
    shipmentStatus: "delivered",
    deliveredAt: new Date("2026-12-01T12:00:00Z"),
    hasOpenReturnClaim: false,
    returnCredit: null,
    cancelledMaybePosted: false,
    cancelledAfterDelivery: false,
    returnReview: null,
  };
}

function readBackHeld(held: ReturnType<typeof heldPayment>) {
  mocks.listHeld.mockResolvedValue([held]);
  mocks.sync.mockResolvedValue({
    kind: "applied",
    payment: held.payment,
    charge: { refundInProgress: false },
  });
  mocks.settle.mockResolvedValue({ kind: "released" });
}

function processor(withSettings = true) {
  return createAsaasPaymentProcessor({
    database,
    cipher,
    settings: withSettings ? settings : null,
    settleLateParcel: mocks.settleLate,
    now: () => NOW,
  });
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.listLate.mockResolvedValue([]);
  mocks.findAccount.mockResolvedValue(account);
  mocks.listOpen.mockResolvedValue([]);
  mocks.listUnpayable.mockResolvedValue([]);
  mocks.listHeld.mockResolvedValue([]);
  mocks.markDeferred.mockResolvedValue(NOW);
});

describe("createAsaasPaymentProcessor", () => {
  it("does nothing while protected payments are off", async () => {
    const round = await processor(false)();

    expect(round).toEqual({
      checked: 0,
      checkoutsClosed: 0,
      held: 0,
      released: 0,
      refundsRequested: 0,
    });
    expect(mocks.listOpen).not.toHaveBeenCalled();
    expect(mocks.listUnpayable).not.toHaveBeenCalled();
  });

  it("reads back the open Asaas payments only", async () => {
    mocks.listOpen.mockResolvedValue([{ id: "payment-1", supplierId: "supplier-1" }]);

    await processor()();

    expect(mocks.listOpen).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ provider: "asaas" }),
    );
    expect(mocks.reconcile).toHaveBeenCalledOnce();
  });

  it("settles each held payment with its charge read back first", async () => {
    const held = heldPayment("payment-1");
    mocks.listHeld.mockResolvedValue([held]);
    mocks.sync.mockResolvedValue({
      kind: "applied",
      payment: held.payment,
      charge: { refundInProgress: false },
    });
    mocks.settle.mockResolvedValue({ kind: "released" });

    const round = await processor()();

    expect(mocks.sync).toHaveBeenCalledWith(expect.anything(), {
      account,
      chargeId: "pay_payment-1",
    });
    expect(mocks.settle).toHaveBeenCalledWith(expect.anything(), { account, held, now: NOW });
    expect(round.released).toBe(1);
  });

  it("leaves alone a payment Asaas already refunded", async () => {
    const held = heldPayment("payment-1");
    mocks.listHeld.mockResolvedValue([held]);
    mocks.sync.mockResolvedValue({
      kind: "applied",
      payment: { ...held.payment, status: "refunded" },
      charge: { refundInProgress: false },
    });

    await processor()();

    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("does not ask for a refund again while Asaas is still making the first one", async () => {
    const held = heldPayment("payment-1");
    mocks.listHeld.mockResolvedValue([held]);
    mocks.sync.mockResolvedValue({
      kind: "applied",
      payment: held.payment,
      charge: { refundInProgress: true },
    });

    await processor()();

    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("tells the team about a refund Asaas keeps until someone authorizes it", async () => {
    const held = heldPayment("payment-1");
    mocks.listHeld.mockResolvedValue([held]);
    mocks.sync.mockResolvedValue({
      kind: "applied",
      payment: held.payment,
      charge: { refundInProgress: true, refundAwaitingAuthorizationCents: 3_300 },
    });

    await processor()();

    expect(mocks.reportAwaitingAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ payment: held.payment }),
      { amountCents: 3_300, now: NOW },
    );
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("leaves for a later round what was read back from Asaas within the last hour", async () => {
    const hourAgo = new Date(NOW.getTime() - 60 * 60 * 1000);

    await processor()();

    expect(mocks.listOpen).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ spacing: { checkedBefore: hourAgo, freshSince: hourAgo } }),
    );
    expect(mocks.listHeld).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ checkedBefore: hourAgo }),
    );
  });

  it("stops reading a supplier's payments in the round once its Asaas account asks to wait", async () => {
    const wait = new AsaasError("Asaas answered 400 on /v3/payments", {
      status: 400,
      issues: ["Serviço temporariamente indisponível devido a excesso de consultas."],
    });
    mocks.listOpen.mockResolvedValue([
      { id: "payment-1", supplierId: "supplier-1" },
      { id: "payment-2", supplierId: "supplier-1" },
      { id: "payment-3", supplierId: "supplier-2" },
    ]);
    mocks.listHeld.mockResolvedValue([heldPayment("payment-4")]);
    mocks.reconcile.mockRejectedValueOnce(wait).mockResolvedValue();

    await processor()();

    expect(mocks.reconcile).toHaveBeenCalledTimes(2);
    expect(mocks.reconcile).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ payment: expect.objectContaining({ id: "payment-3" }) }),
    );
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("goes on with the other payments when Asaas fails on one", async () => {
    mocks.listHeld.mockResolvedValue([heldPayment("payment-1"), heldPayment("payment-2")]);
    mocks.sync
      .mockRejectedValueOnce(new AsaasError("Asaas answered 503", { status: 503 }))
      .mockResolvedValueOnce({ kind: "ignored", reason: "unchanged" });
    mocks.settle.mockResolvedValue({ kind: "refund_requested", reason: "cancelled" });

    const round = await processor()();

    expect(mocks.settle).toHaveBeenCalledOnce();
    expect(round).toMatchObject({ held: 2, refundsRequested: 1 });
  });

  // Regression: one payment SellBridge could not read stopped the whole round, so no other
  // payment was checked, released or refunded until someone fixed it.
  it("goes on with the other open payments when one cannot be read, and tells the team", async () => {
    mocks.listOpen.mockResolvedValue([
      { id: "payment-1", supplierId: "supplier-1", amountCents: 10_000 },
      { id: "payment-2", supplierId: "supplier-1", amountCents: 10_000 },
    ]);
    mocks.reconcile.mockRejectedValueOnce(new RangeError("not a date")).mockResolvedValueOnce();

    const problems = await problemsLoggedBy(processor());

    expect(mocks.reconcile).toHaveBeenCalledTimes(2);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ event: "asaas.payment_check_failed", area: "payments" });
  });

  it("goes on with the other held payments when one cannot be read, and tells the team", async () => {
    const second = heldPayment("payment-2");
    mocks.listHeld.mockResolvedValue([heldPayment("payment-1"), second]);
    mocks.sync.mockRejectedValueOnce(new RangeError("not a date")).mockResolvedValueOnce({
      kind: "applied",
      payment: second.payment,
      charge: { refundInProgress: false },
    });
    mocks.settle.mockResolvedValue({ kind: "released" });

    const problems = await problemsLoggedBy(processor());

    expect(mocks.settle).toHaveBeenCalledOnce();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ event: "asaas.payment_check_failed", area: "payments" });
  });

  it("hands the team the held money of a supplier whose Asaas account is out of service", async () => {
    mocks.findAccount.mockResolvedValue({ ...account, status: "error" });
    const held = heldPayment("payment-1");
    mocks.listHeld.mockResolvedValue([held]);

    await processor()();

    expect(mocks.sync).not.toHaveBeenCalled();
    expect(mocks.markChecked).toHaveBeenCalledOnce();
    expect(mocks.reportWithoutAccount).toHaveBeenCalledWith(held, NOW);
  });

  it("tells the team once Asaas has kept payments waiting for more than two hours", async () => {
    mocks.listOpen.mockResolvedValue([{ id: "payment-1", supplierId: "supplier-1" }]);
    mocks.reconcile.mockRejectedValue(new AsaasError("Asaas answered 503", { status: 503 }));
    mocks.markDeferred.mockResolvedValue(new Date(NOW.getTime() - 3 * 60 * 60 * 1000));

    const problems = await problemsLoggedBy(processor());

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      event: "payments.provider_stuck",
      area: "payments",
      message: expect.stringContaining("Asaas sem responder há mais de 2 horas: 1 pagamento"),
    });
  });

  // Regression: the charge read cleared the wait before the release ran, so a release or refund
  // that Asaas kept refusing restarted the clock every round and never reached Problemas.
  it("keeps counting the wait while Asaas reads the charge but refuses the release", async () => {
    const held = heldPayment("payment-1");
    mocks.listHeld.mockResolvedValue([held]);
    mocks.sync.mockResolvedValue({
      kind: "applied",
      payment: held.payment,
      charge: { refundInProgress: false },
    });
    mocks.settle.mockRejectedValue(new AsaasError("Asaas answered 503", { status: 503 }));
    mocks.markDeferred.mockResolvedValue(new Date(NOW.getTime() - 3 * 60 * 60 * 1000));

    const problems = await problemsLoggedBy(processor());

    expect(mocks.clearDeferral).not.toHaveBeenCalled();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ event: "payments.provider_stuck" });
  });

  it("keeps a short Asaas outage off Problemas and forgets it once Asaas answers", async () => {
    mocks.listOpen.mockResolvedValue([{ id: "payment-1", supplierId: "supplier-1" }]);
    mocks.reconcile.mockRejectedValueOnce(new AsaasError("Asaas answered 503", { status: 503 }));
    mocks.markDeferred.mockResolvedValue(new Date(NOW.getTime() - 10 * 60 * 1000));

    const outage = await problemsLoggedBy(processor());
    await processor()();

    expect(outage).toEqual([]);
    expect(mocks.clearDeferral).toHaveBeenCalledWith(database, "payment-1");
  });
});

function unpaidParcel(id: string) {
  return {
    id,
    supplierId: "supplier-1",
    shipmentId: `shipment-${id}`,
    preferenceId: `pay_${id}`,
    status: "pending",
    amountCents: 10_000,
  };
}

describe("open charges beside a held payment", () => {
  it("removes the open charges left beside a recently paid charge", async () => {
    const held = heldPayment("payment-1", "approved", new Date("2026-12-11T12:00:00Z"));
    readBackHeld(held);

    await processor()();

    expect(mocks.closeBesidePaid).toHaveBeenCalledWith(expect.anything(), {
      account,
      payment: held.payment,
    });
  });

  it("leaves alone the charges of a parcel whose checkout closed days ago", async () => {
    readBackHeld(heldPayment("payment-1", "approved", new Date("2026-12-06T12:00:00Z")));

    await processor()();

    expect(mocks.closeBesidePaid).not.toHaveBeenCalled();
  });

  it("leaves alone the charges of a payment taken back by the card issuer", async () => {
    readBackHeld(heldPayment("payment-1", "charged_back", new Date("2026-12-11T12:00:00Z")));

    await processor()();

    expect(mocks.closeBesidePaid).not.toHaveBeenCalled();
  });

  it("tries the removal again next round when Asaas cannot be reached", async () => {
    readBackHeld(heldPayment("payment-1", "approved", new Date("2026-12-11T12:00:00Z")));
    mocks.closeBesidePaid.mockRejectedValue(new AsaasError("Asaas answered 503", { status: 503 }));

    await processor()();

    expect(mocks.markDeferred).toHaveBeenCalledOnce();
    expect(mocks.clearDeferral).not.toHaveBeenCalled();
  });
});

describe("open charges of orders that may no longer be paid", () => {
  it("closes the open charges and takes the checkout back", async () => {
    mocks.listUnpayable.mockResolvedValue([unpaidParcel("payment-1")]);
    mocks.closeCharges.mockResolvedValue("closed");

    const round = await processor()();

    expect(mocks.closeCharges).toHaveBeenCalledWith(expect.anything(), {
      account,
      payment: expect.objectContaining({ id: "payment-1" }),
      reason: "order_unpayable",
    });
    expect(mocks.closeCheckout).toHaveBeenCalledWith(database, {
      paymentId: "payment-1",
      preferenceId: "pay_payment-1",
    });
    expect(round.checkoutsClosed).toBe(1);
  });

  it("keeps the checkout of a charge found paid, which was recorded instead", async () => {
    mocks.listUnpayable.mockResolvedValue([unpaidParcel("payment-1")]);
    mocks.closeCharges.mockResolvedValue("paid");

    await processor()();

    expect(mocks.closeCheckout).not.toHaveBeenCalled();
  });

  it("leaves the parcel for the next round when its account is not connected", async () => {
    mocks.listUnpayable.mockResolvedValue([unpaidParcel("payment-1")]);
    mocks.findAccount.mockResolvedValue({ ...account, status: "error" });

    const round = await processor()();

    expect(mocks.closeCharges).not.toHaveBeenCalled();
    expect(mocks.markChecked).toHaveBeenCalledWith(database, { paymentId: "payment-1", now: NOW });
    expect(round.checkoutsClosed).toBe(0);
  });

  it("goes on with the other parcels when Asaas cannot be reached about one", async () => {
    mocks.listUnpayable.mockResolvedValue([unpaidParcel("payment-1"), unpaidParcel("payment-2")]);
    mocks.closeCharges
      .mockRejectedValueOnce(new AsaasError("down", { status: 503 }))
      .mockResolvedValueOnce("closed");

    const round = await processor()();

    expect(mocks.closeCheckout).toHaveBeenCalledTimes(1);
    expect(mocks.markDeferred).toHaveBeenCalledWith(database, { paymentId: "payment-1", now: NOW });
    expect(round.checkoutsClosed).toBe(1);
  });
});
