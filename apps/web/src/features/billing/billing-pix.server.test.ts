import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  owner: vi.fn<(...input: unknown[]) => Promise<void>>(),
  account: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  client: {
    getPixQrCode: vi.fn<AsaasBillingClient["getPixQrCode"]>(),
    getCharge: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  },
}));
import type { AsaasBillingClient } from "@sellbridge/payments/asaas";

vi.mock("@sellbridge/database/repositories", () => ({
  requireBillingOwner: mocks.owner,
  getBillingAccount: mocks.account,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("./billing-config.server", () => ({ billingClient: () => mocks.client }));

import { AsaasError } from "@sellbridge/payments/asaas";
import { billingPaymentOf, isBillingPixPaid } from "./billing-pix.server";

const client = mocks.client;
const PIX_CHARGE = {
  id: "pay_1",
  customer: "cus_a",
  status: "PENDING",
  value: 197.9,
  billingType: "PIX",
  dueDate: "2026-12-01",
  invoiceUrl: "https://asaas.test/i/1",
};
const QR_CODE = {
  encodedImage: "iVBORw0KGgo=",
  payload: "00020101021226820014br.gov.bcb.pix",
  expirationDate: "2026-12-05 23:59:59",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.owner.mockResolvedValue();
  mocks.account.mockResolvedValue({ customerId: "cus_a" });
  mocks.client.getPixQrCode.mockResolvedValue(QR_CODE);
});

describe("billingPaymentOf", () => {
  it("gives the Pix code to pay inside SellBridge, valid until the charge's due date", async () => {
    const payment = await billingPaymentOf(client, PIX_CHARGE, "SellBridge Pro · mensalidade");

    expect(mocks.client.getPixQrCode).toHaveBeenCalledWith("pay_1");
    expect(payment).toEqual({
      url: "https://asaas.test/i/1",
      pix: {
        paymentId: "pay_1",
        amountCents: 19_790,
        description: "SellBridge Pro · mensalidade",
        qrCodePngBase64: QR_CODE.encodedImage,
        copyCode: QR_CODE.payload,
        validUntil: "2026-12-02T02:59:59.000Z",
      },
    });
  });

  it("keeps a card charge on the Asaas page without asking for a Pix code", async () => {
    const payment = await billingPaymentOf(
      client,
      { ...PIX_CHARGE, billingType: "CREDIT_CARD" },
      "SellBridge Pro · mensalidade",
    );

    expect(mocks.client.getPixQrCode).not.toHaveBeenCalled();
    expect(payment).toEqual({ url: "https://asaas.test/i/1" });
  });

  it("falls back to the Asaas page when Asaas does not give the Pix code", async () => {
    mocks.client.getPixQrCode.mockRejectedValueOnce(new AsaasError("refused", { status: 400 }));

    const payment = await billingPaymentOf(client, PIX_CHARGE, "SellBridge Pro · mensalidade");

    expect(payment).toEqual({ url: "https://asaas.test/i/1" });
  });

  it("lets an unexpected failure surface instead of hiding it", async () => {
    mocks.client.getPixQrCode.mockRejectedValueOnce(new TypeError("broken"));

    await expect(billingPaymentOf(client, PIX_CHARGE, "x")).rejects.toThrow("broken");
  });
});

describe("isBillingPixPaid", () => {
  const input = { tenantId: "tenant-a", userId: "owner-a", paymentId: "pay_1" };

  it("says a received Pix is paid", async () => {
    mocks.client.getCharge.mockResolvedValue({ ...PIX_CHARGE, status: "RECEIVED" });

    await expect(isBillingPixPaid(input)).resolves.toEqual({ paid: true });
  });

  it("says a Pix still waiting is not paid", async () => {
    mocks.client.getCharge.mockResolvedValue(PIX_CHARGE);

    await expect(isBillingPixPaid(input)).resolves.toEqual({ paid: false });
  });

  it("refuses to read a charge of another subscriber", async () => {
    mocks.client.getCharge.mockResolvedValue({ ...PIX_CHARGE, customer: "cus_other" });

    await expect(isBillingPixPaid(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses an account that never subscribed", async () => {
    mocks.account.mockResolvedValue(null);
    mocks.client.getCharge.mockResolvedValue({ ...PIX_CHARGE, status: "RECEIVED" });

    await expect(isBillingPixPaid(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
