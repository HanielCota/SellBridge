import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findPayable: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  claim: vi.fn<(paymentId: string) => Promise<boolean>>(),
  release: vi.fn<(paymentId: string) => Promise<void>>(),
  consume:
    vi.fn<(...input: unknown[]) => Promise<{ allowed: boolean; retryAfter: number | null }>>(),
  pay: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  holder: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  refusal: vi.fn<(...input: unknown[]) => string | null>(),
  view: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  usable: vi.fn<(...input: unknown[]) => boolean>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({ findPayableShipment: mocks.findPayable }));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/queues", () => ({
  claimCardAttempt: mocks.claim,
  releaseCardAttempt: mocks.release,
  sharedRateLimitStore: () => ({ consume: mocks.consume }),
}));
vi.mock("./asaas-checkout.server", async (importOriginal) => ({
  cardRefusalMessage: (await importOriginal<typeof import("./asaas-checkout.server")>())
    .cardRefusalMessage,
  cardHolderOf: mocks.holder,
  payAsaasParcelByCard: mocks.pay,
}));
vi.mock("./asaas.server", () => ({
  ownStockSupplierIds: async () => new Set<string>(),
  receivingAccountsOf: async () => ({ asaas: { id: "account-1" } }),
  isAsaasUsable: mocks.usable,
}));
vi.mock("./supplier-payments.server", () => ({
  checkoutRefusal: mocks.refusal,
  loadResellerSupplierPayment: mocks.view,
}));

import { payParcelByCard } from "./card-payment.server";

const request = {
  tenantId: "tenant-1",
  shipmentId: "6a1f4d7e-9a43-4b2d-8c3e-4f505f0c9a3e",
  card: {
    number: "4111111111111111",
    holderName: "ANA REVENDEDORA",
    expiry: { month: "05", year: "2031" },
    securityCode: "123",
    holderDocument: "52998224725",
    phone: "11987654321",
    cep: "01001000",
    addressNumber: "10",
  },
  impersonatedBy: null,
};
const pendingPayment = {
  id: "payment-1",
  provider: "asaas",
  status: "pending",
  preferenceId: "pay_1",
};

beforeEach(() => {
  mocks.findPayable.mockResolvedValue({ supplierId: "supplier-1", payment: pendingPayment });
  mocks.refusal.mockImplementation((_payable, linked) => (linked === true ? null : "no account"));
  mocks.usable.mockReturnValue(true);
  mocks.holder.mockResolvedValue({ name: "Ana" });
  mocks.consume.mockResolvedValue({ allowed: true, retryAfter: null });
  mocks.claim.mockResolvedValue(true);
  mocks.release.mockResolvedValue();
  mocks.view.mockResolvedValue({ badge: { kind: "paid" } });
});

afterEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe("payParcelByCard", () => {
  it("charges the card once the parcel is free and returns the paid payment", async () => {
    mocks.pay.mockResolvedValue({ kind: "paid" });

    const view = await payParcelByCard(request);

    expect(view).toEqual({ badge: { kind: "paid" } });
    expect(mocks.claim).toHaveBeenCalledWith("payment-1");
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("reads the payment back with the parcel ids only, never with the card", async () => {
    mocks.pay.mockResolvedValue({ kind: "paid" });

    await payParcelByCard(request);

    expect(mocks.view).toHaveBeenCalledWith({
      tenantId: request.tenantId,
      shipmentId: request.shipmentId,
    });
    expect(JSON.stringify(mocks.findPayable.mock.calls)).not.toContain(request.card.number);
  });

  it("keeps the card out of every message when the payment fails", async () => {
    mocks.pay.mockResolvedValue({ kind: "refused" });

    const failure = await payParcelByCard(request).catch((error: unknown) => error);

    if (!(failure instanceof Error)) throw new Error("expected the payment to fail");
    const shown = JSON.stringify({ failure, message: failure.message });
    expect(shown).not.toContain(request.card.number);
    expect(shown).not.toContain(`"${request.card.securityCode}"`);
  });

  it("refuses a second card while another attempt on the parcel is running", async () => {
    mocks.claim.mockResolvedValue(false);

    await expect(payParcelByCard(request)).rejects.toThrow("Já tem um pagamento com cartão");
    expect(mocks.pay).not.toHaveBeenCalled();
  });

  it("frees the parcel for another card after a refusal", async () => {
    mocks.pay.mockResolvedValue({ kind: "refused" });

    await expect(payParcelByCard(request)).rejects.toThrow("O banco recusou o cartão");
    expect(mocks.release).toHaveBeenCalledWith("payment-1");
  });

  it("keeps the parcel held while the outcome is unknown", async () => {
    mocks.pay.mockResolvedValue({ kind: "unconfirmed" });

    await expect(payParcelByCard(request)).rejects.toThrow("para não pagar duas vezes");
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("keeps the parcel held when the payment call itself fails", async () => {
    mocks.pay.mockRejectedValue(new Error("Não conseguimos conferir com o Asaas agora."));

    await expect(payParcelByCard(request)).rejects.toThrow("Não conseguimos conferir");
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("refuses the attempt once a card limit is spent", async () => {
    mocks.consume.mockResolvedValueOnce({ allowed: false, retryAfter: 300 });

    await expect(payParcelByCard(request)).rejects.toThrow("muitas vezes");
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it("refuses the attempt when the limit cannot be counted", async () => {
    mocks.consume.mockRejectedValue(new Error("redis down"));

    await expect(payParcelByCard(request)).rejects.toThrow("Não conseguimos conferir");
    expect(mocks.pay).not.toHaveBeenCalled();
  });

  it("refuses the card once the account can no longer be charged through", async () => {
    mocks.usable.mockReturnValue(false);

    const attempt = payParcelByCard(request);

    await expect(attempt).rejects.toThrow("no account");
    expect(mocks.pay).not.toHaveBeenCalled();
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it("refuses a parcel that can no longer be paid here", async () => {
    mocks.refusal.mockReturnValue("Este envio já foi encerrado: não dá mais para pagar por aqui.");

    await expect(payParcelByCard(request)).rejects.toThrow("Este envio já foi encerrado");
    expect(mocks.consume).not.toHaveBeenCalled();
  });

  it("refuses a parcel the local record already shows as paid", async () => {
    mocks.findPayable.mockResolvedValue({
      supplierId: "supplier-1",
      payment: { ...pendingPayment, status: "approved" },
    });

    await expect(payParcelByCard(request)).rejects.toThrow("já foi pago");
    expect(mocks.pay).not.toHaveBeenCalled();
  });

  it("refuses during a team visit", async () => {
    await expect(payParcelByCard({ ...request, impersonatedBy: "admin-1" })).rejects.toThrow(
      "visita da equipe",
    );
  });
});
