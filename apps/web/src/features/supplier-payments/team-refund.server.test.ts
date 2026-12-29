import type { ManualRefundCase, ShipmentPayment } from "@sellbridge/database/repositories";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findCase: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  findPayment: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  listLate: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
  inReview: vi.fn<(...input: unknown[]) => Promise<Date | null>>(),
  cancelLate: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
  retry: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@sellbridge/database/repositories", () => ({
  findManualRefundCase: mocks.findCase,
  findShipmentPayment: mocks.findPayment,
  listLateParcels: mocks.listLate,
  findLateParcelInReview: mocks.inReview,
  cancelLateParcel: mocks.cancelLate,
  retryRefusedRefund: mocks.retry,
  isRefundRetryable: () => true,
}));

const { loadParcelTeamRefund, loadTeamRefund, refundByTeam } = await import("./team-refund.server");

const PAYMENT_ID = "11111111-1111-4111-8111-111111111111";
const DUE_AT = new Date("2026-12-26T13:00:00Z");

function refundCase(payment: Partial<ShipmentPayment> = {}) {
  return {
    payment: {
      id: PAYMENT_ID,
      provider: "asaas",
      status: "approved",
      amountCents: 4827,
      payerFeeCents: 150,
      refundFailedAt: null,
      refundRequestedAt: null,
      teamDecision: null,
      teamDecisionAt: null,
      ...payment,
    },
    tenantId: "tenant",
    orderId: "order",
    orderNumber: "2000123",
    resellerName: "Loja Azul",
    supplierName: "Fornecedor Sul",
  } satisfies Omit<ManualRefundCase, "payment"> & { payment: Partial<ShipmentPayment> };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findCase.mockResolvedValue(refundCase());
  mocks.listLate.mockResolvedValue([{ dueAt: DUE_AT }]);
  mocks.inReview.mockResolvedValue(null);
  mocks.cancelLate.mockResolvedValue(true);
  mocks.retry.mockResolvedValue(true);
});

describe("loadTeamRefund", () => {
  it("offers the whole amount paid, fee included, for a late parcel", async () => {
    expect(await loadTeamRefund(PAYMENT_ID, "admin")).toMatchObject({
      state: "late",
      amountCents: 4977,
      since: DUE_AT.toISOString(),
      actionable: true,
      canRefund: true,
    });
  });

  it("shows the refund without its button to who is not an administrator", async () => {
    expect(await loadTeamRefund(PAYMENT_ID, "agent")).toMatchObject({ canRefund: false });
  });

  it("shows why the money waits, without the button, while Shopee decides on a cancellation", async () => {
    mocks.listLate.mockResolvedValue([]);
    mocks.inReview.mockResolvedValue(DUE_AT);

    expect(await loadTeamRefund(PAYMENT_ID, "admin")).toMatchObject({
      state: "cancel_review",
      since: DUE_AT.toISOString(),
      actionable: false,
    });
  });

  it("offers nothing for a paid parcel still in time", async () => {
    mocks.listLate.mockResolvedValue([]);

    expect(await loadTeamRefund(PAYMENT_ID, "admin")).toBeNull();
  });

  it.each([
    ["asked", { refundRequestedAt: DUE_AT }],
    ["asked", { teamDecision: "refund", teamDecisionAt: DUE_AT }],
    ["refused", { refundRequestedAt: DUE_AT, refundFailedAt: DUE_AT }],
    ["refunded", { status: "refunded" }],
  ] as const)("reads as %s from the payment itself", async (state, payment) => {
    mocks.findCase.mockResolvedValue(refundCase(payment));

    expect(await loadTeamRefund(PAYMENT_ID, "admin")).toMatchObject({
      state,
      actionable: state === "refused",
    });
  });

  it("shows nothing on a parcel paid outside Asaas", async () => {
    mocks.findPayment.mockResolvedValue({ id: PAYMENT_ID, provider: "mercado_pago" });

    expect(await loadParcelTeamRefund("shipment", "admin")).toBeNull();
  });
});

describe("refundByTeam", () => {
  const request = { shipmentPaymentId: PAYMENT_ID, userId: "staff", role: "admin" } as const;

  it("cancels the late parcel in the name of who pressed the button", async () => {
    await refundByTeam(request);

    expect(mocks.cancelLate).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        paymentId: PAYMENT_ID,
        orderId: "order",
        cancellation: { by: "team", userId: "staff" },
      }),
    );
    expect(mocks.retry).not.toHaveBeenCalled();
  });

  it("asks again only what Asaas refused, without cancelling anything", async () => {
    mocks.findCase.mockResolvedValue(refundCase({ refundFailedAt: DUE_AT }));

    await refundByTeam(request);

    expect(mocks.retry).toHaveBeenCalledOnce();
    expect(mocks.cancelLate).not.toHaveBeenCalled();
  });

  it("says to wait for Shopee when the buyer asked to cancel before the button was pressed", async () => {
    mocks.cancelLate.mockResolvedValue(false);
    mocks.inReview.mockResolvedValue(DUE_AT);

    await expect(refundByTeam(request)).rejects.toThrow("Espere a decisão dela");
  });

  it("says somebody already settled it when nothing was recorded", async () => {
    mocks.cancelLate.mockResolvedValue(false);

    await expect(refundByTeam(request)).rejects.toThrow("Atualize a página para ver como ficou.");
  });
});
