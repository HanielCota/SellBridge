import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  openCharge: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  readPixCode: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  payByCard: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  holderPhone: vi.fn<() => string | null>(() => "11987654321"),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  findBillingHolder: async () => ({
    fullName: "Ana Revendedora",
    cpf: "52998224725",
    phone: mocks.holderPhone(),
    company: null,
    address: { cep: "01001000", number: "10" },
  }),
  findBillingOwnerEmail: async () => "ana@revenda.test",
  findPayableShipment: async () => null,
}));
vi.mock("@sellbridge/payments/asaas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/payments/asaas")>()),
  openAsaasCharge: mocks.openCharge,
  readAsaasPixCode: mocks.readPixCode,
  payAsaasChargeByCard: mocks.payByCard,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  tokenCipher: { encrypt: (value: string) => value, decrypt: (value: string) => value },
}));
vi.mock("@/lib/server/environment", () => ({
  environment: {
    APP_URL: "https://app.sellbridge.test",
    ADMIN_EMAILS: ["time@sellbridge.test"],
    ASAAS_API_URL: "https://asaas.test/v3",
    ASAAS_API_KEY: "platform-key",
    ASAAS_WALLET_ID: "wallet_sellbridge",
    ASAAS_WEBHOOK_TOKEN: "t".repeat(40),
  },
}));

import { AsaasError } from "@sellbridge/payments/asaas";
import { logger } from "@sellbridge/shared/logger";
import { problemsLoggedBy } from "@sellbridge/shared/problem-capture-testing";
import type {
  PayableShipment,
  ShipmentPayment,
  SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import {
  cardHolderDefaults,
  cardHolderOf,
  cardRefusalMessage,
  openAsaasCheckout,
  payAsaasParcelByCard,
  refuseBelowAsaasMinimum,
} from "./asaas-checkout.server";

const SUPPLIER_ID = "5f0c9a3e-6a1f-4d7e-9a43-8b2d1c3e4f50";
const payment: ShipmentPayment = {
  id: "0b8f7a6e-1c2d-4e3f-8a9b-7c6d5e4f3a21",
  shipmentId: "6a1f4d7e-9a43-4b2d-8c3e-4f505f0c9a3e",
  supplierId: SUPPLIER_ID,
  provider: "asaas",
  status: "pending",
  amountCents: 8000,
  platformFeeCents: 80,
  platformFeeBasisPoints: 100,
  payerFeeCents: 99,
  preferenceId: null,
  checkoutUrl: null,
  checkoutExpiresAt: null,
  providerPaymentId: null,
  paymentMethod: null,
  paidAt: null,
  providerFeeCents: null,
  checkedAt: null,
  refundReason: null,
  refundRequestedAt: null,
  refundAskedAt: null,
  refundFailedAt: null,
  refundError: null,
  refundHeldAt: null,
  escrowId: null,
  escrowStatus: null,
  escrowExpiresAt: null,
  releaseRequestedAt: null,
  releasedAt: null,
  directToSupplier: false,
  teamDecision: null,
  teamDecisionAt: null,
  teamDecisionByUserId: null,
  providerDeferredSince: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const account: SupplierPaymentAccount = {
  id: "account-1",
  supplierId: SUPPLIER_ID,
  provider: "asaas",
  providerAccountId: "acc_1",
  status: "connected",
  accessTokenEnc: "asaas-key",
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
const payable: PayableShipment = {
  shipmentId: payment.shipmentId,
  orderId: "order-1",
  externalOrderId: "2000123",
  orderStatus: "paid",
  supplierId: SUPPLIER_ID,
  supplierName: "Cestaria",
  catalogKind: "supplier",
  status: "forwarded",
  cancelledMaybePosted: false,
  cancelledAfterDelivery: false,
  amountCents: 8000,
  payment,
};
const checkout = {
  tenantId: "tenant-1",
  payable,
  account,
  payment,
  payMethod: "PIX" as const,
  successUrl: "https://app.sellbridge.test/pedidos/1",
};

describe("openAsaasCheckout", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mocks.openCharge.mockReset();
    mocks.readPixCode.mockReset();
  });

  const opened = {
    kind: "opened",
    checkoutUrl: "https://sandbox.asaas.com/i/pay_1",
    chargeId: "pay_1",
    dueDate: "2026-12-12",
  };

  it("hands the reseller the Pix code instead of the gateway's page", async () => {
    mocks.openCharge.mockResolvedValue(opened);
    mocks.readPixCode.mockResolvedValue({
      qrCodePngBase64: "iVBORw0KGgo=",
      copyCode: "00020101021226820014br.gov.bcb.pix",
      validUntil: new Date("2026-12-13T02:59:59Z"),
    });

    const result = await openAsaasCheckout(checkout);

    expect(result).toEqual({
      kind: "pix",
      amountCents: 8099,
      pix: {
        qrCodePngBase64: "iVBORw0KGgo=",
        copyCode: "00020101021226820014br.gov.bcb.pix",
        validUntil: "2026-12-13T02:59:59.000Z",
      },
    });
    expect(JSON.stringify(result)).not.toContain("asaas");
    expect(mocks.readPixCode).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ chargeId: "pay_1", dueDate: "2026-12-12" }),
    );
  });

  it("opens SellBridge's own card form instead of the gateway's page", async () => {
    mocks.openCharge.mockResolvedValue(opened);

    const result = await openAsaasCheckout({ ...checkout, payMethod: "CREDIT_CARD" });

    expect(result).toEqual({ kind: "card", amountCents: 8099 });
    expect(mocks.readPixCode).not.toHaveBeenCalled();
  });

  it("tells the team Asaas's own reason when Asaas refuses the charge, keeping the reseller's message", async () => {
    mocks.openCharge.mockRejectedValue(
      new AsaasError("Asaas answered 400 on /v3/payments", {
        status: 400,
        codes: ["invalid_object"],
        issues: ["O CPF/CNPJ informado é inválido."],
      }),
    );
    let refusal: unknown = null;

    const problems = await problemsLoggedBy(async () => {
      refusal = await openAsaasCheckout(checkout).catch((error: unknown) => error);
    }, "web");

    expect(refusal).toBeInstanceOf(Error);
    expect(String(refusal)).toMatch(/Não conseguimos conferir/);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      event: "asaas.supplier_payment_refused",
      area: "payments",
    });
    expect(problems[0]?.message).toContain("O CPF/CNPJ informado é inválido.");
    expect(problems[0]?.message).toContain("2000123");
  });

  it("tells the team Asaas asked to wait, not that it refused, when the account is over its limits", async () => {
    mocks.openCharge.mockRejectedValue(
      new AsaasError("Asaas answered 400 on /v3/payments", {
        status: 400,
        path: "/v3/payments",
        issues: [
          "Serviço temporariamente indisponível devido a excesso de consultas. Tente novamente mais tarde.",
        ],
      }),
    );
    let refusal: unknown = null;

    const problems = await problemsLoggedBy(async () => {
      refusal = await openAsaasCheckout(checkout).catch((error: unknown) => error);
    }, "web");

    expect(String(refusal)).toMatch(/Tente de novo em alguns minutos/);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ event: "asaas.supplier_payment_rate_limited" });
    expect(problems[0]?.message).toContain("pediu para esperar");
    expect(problems[0]?.message).toContain("Nada foi cobrado");
    expect(problems[0]?.message).not.toContain("cai na mesma recusa");
  });

  it("keeps a passing Asaas outage off the problems page", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mocks.openCharge.mockRejectedValue(
      new AsaasError("Asaas answered 503 on /v3/payments", { status: 503 }),
    );

    const problems = await problemsLoggedBy(async () => {
      await openAsaasCheckout(checkout).catch(() => undefined);
    }, "web");

    expect(problems).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      "asaas.checkout_failed",
      expect.objectContaining({ status: 503 }),
    );
  });
});

describe("card payment on the server", () => {
  const card = {
    number: "4111111111111111",
    holderName: "ANA REVENDEDORA",
    expiry: { month: "05", year: "2031" },
    securityCode: "123",
    holderDocument: "52998224725",
    phone: "11912345678",
    cep: "30140071",
    addressNumber: "250",
  };
  const holder = {
    name: "Ana Revendedora",
    email: "ana@revenda.test",
    cpfCnpj: "52998224725",
    postalCode: "01001000",
    addressNumber: "10",
    phone: "11987654321",
  };

  afterEach(() => {
    mocks.payByCard.mockReset();
    mocks.holderPhone.mockReset();
    mocks.holderPhone.mockReturnValue("11987654321");
  });

  it("charges the card on the open charge with the reseller's billing data", async () => {
    mocks.payByCard.mockResolvedValue({ kind: "paid" });

    const result = await payAsaasParcelByCard({
      account,
      payment: { ...payment, preferenceId: "pay_1" },
      card,
      holder: await cardHolderOf("tenant-1", card),
    });

    expect(result).toEqual({ kind: "paid" });
    expect(mocks.payByCard).toHaveBeenCalledWith(expect.anything(), {
      account,
      chargeId: "pay_1",
      card: {
        holderName: "ANA REVENDEDORA",
        number: "4111111111111111",
        expiryMonth: "05",
        expiryYear: "2031",
        securityCode: "123",
      },
      holder: { ...holder, phone: "11912345678", postalCode: "30140071", addressNumber: "250" },
    });
  });

  it("sends another person's card with the CPF and name typed on the form", async () => {
    const holderOfOtherCard = await cardHolderOf("tenant-1", {
      ...card,
      holderDocument: "11144477735",
      holderName: "BRUNO SOCIO",
    });

    expect(holderOfOtherCard).toMatchObject({ name: "BRUNO SOCIO", cpfCnpj: "11144477735" });
  });

  it("never logs Asaas's descriptions when the card payment fails", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mocks.payByCard.mockRejectedValue(
      new AsaasError("Asaas answered 422 on /v3/payments/pay_1/payWithCreditCard", {
        status: 422,
        codes: ["invalid_creditCard"],
        issues: ["Cartão 4111111111111111 inválido"],
      }),
    );

    await expect(
      payAsaasParcelByCard({
        account,
        payment: { ...payment, preferenceId: "pay_1" },
        card,
        holder,
      }),
    ).rejects.toThrow(/Não conseguimos conferir/);

    expect(JSON.stringify(warn.mock.calls)).not.toContain("4111111111111111");
  });

  it("tells the reseller not to pay again when Asaas could not even be read back", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mocks.payByCard.mockRejectedValue(
      new AsaasError("Asaas unreachable on /v3/payments/pay_1", { status: null }),
    );

    await expect(
      payAsaasParcelByCard({
        account,
        payment: { ...payment, preferenceId: "pay_1" },
        card,
        holder,
      }),
    ).rejects.toThrow(/para não pagar duas vezes/);
  });

  it("tells the reseller the bank refused the card", () => {
    expect(cardRefusalMessage({ kind: "refused" })).toBe(
      "O banco recusou o cartão. Confira os dados ou use outro cartão.",
    );
  });

  it("tells the reseller not to pay again while the outcome is unknown", () => {
    expect(cardRefusalMessage({ kind: "unconfirmed" })).toContain("para não pagar duas vezes");
  });

  it("has no message when the card was charged", () => {
    expect(cardRefusalMessage({ kind: "paid" })).toBeNull();
  });

  it("fills the form's contact from the account's billing data, empty when missing", async () => {
    mocks.holderPhone.mockReturnValue(null);

    const defaults = await cardHolderDefaults("tenant-1");

    expect(defaults).toEqual({
      holderDocument: "52998224725",
      phone: "",
      cep: "01001000",
      addressNumber: "10",
    });
  });
});

describe("refuseBelowAsaasMinimum", () => {
  it("lets a parcel of exactly R$ 5,00 through", () => {
    expect(() => refuseBelowAsaasMinimum({ ...payable, amountCents: 500 })).not.toThrow();
  });

  it("refuses a parcel under R$ 5,00 with the usual message and tells the team", async () => {
    let refusal: unknown = null;

    const problems = await problemsLoggedBy(() => {
      try {
        refuseBelowAsaasMinimum({ ...payable, amountCents: 499 });
      } catch (error) {
        refusal = error;
      }
    }, "web");

    expect(String(refusal)).toMatch(/Não conseguimos conferir/);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      event: "asaas.supplier_payment_below_minimum",
      area: "payments",
    });
    expect(problems[0]?.message).toMatch(/R\$\s4,99/);
  });
});
