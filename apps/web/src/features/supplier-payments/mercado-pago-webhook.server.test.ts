import { randomInt, randomUUID } from "node:crypto";
import {
  applyProviderPayment,
  findShipmentPaymentById,
  forwardOrder,
  markSupplierPaymentAccountError,
  savePaymentPreference,
  startShipmentPayment,
  upsertStoreConnection,
  upsertSupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import {
  orderItems,
  orders,
  orderShipments,
  supplierPaymentAccounts,
} from "@sellbridge/database/schema";
import {
  createTestSupplierProduct,
  createTestTenants,
  testAddress,
  testStoreInput,
} from "@sellbridge/database/testing";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mercadoPagoSignatureFor } from "./mercado-pago-signature";

vi.mock("@sellbridge/payments/mercado-pago", async (importOriginal) => {
  const original = await importOriginal<typeof import("@sellbridge/payments/mercado-pago")>();
  return {
    ...original,
    // The hidden Mercado Pago code is tested switched on; the app keeps it off.
    mercadoPagoSettingsFrom: (
      environment: Parameters<typeof original.mercadoPagoSettingsFrom>[0],
    ) => original.mercadoPagoSettingsFrom(environment, true),
  };
});
// Only Mercado Pago's HTTP API is a stand-in (fetch): accounts, parcels and checkouts are rows
// on the test Postgres, and tokens go through a real cipher with a throwaway key.
vi.mock("@/lib/server/database", () => import("@/testing/real-database"));
vi.mock("@/lib/server/marketplaces", async () => {
  const { randomBytes } = await import("node:crypto");
  const { createTokenCipher } = await import("@sellbridge/shared/token-cipher");
  return { tokenCipher: createTokenCipher(randomBytes(32).toString("base64")) };
});
vi.mock("@/lib/server/environment", () => ({
  environment: {
    APP_URL: "https://app.sellbridge.test",
    MERCADO_PAGO_CLIENT_ID: "client",
    MERCADO_PAGO_CLIENT_SECRET: "secret",
    MERCADO_PAGO_WEBHOOK_SECRET: "signature-secret",
    MERCADO_PAGO_TEST_MODE: false,
    MERCADO_PAGO_API_URL: "https://api.mercadopago.test",
    MERCADO_PAGO_AUTH_URL: "https://auth.mercadopago.test",
  },
}));

import { syncMercadoPagoPayment } from "@sellbridge/payments/mercado-pago";
import { database } from "@/lib/server/database";
import { tokenCipher } from "@/lib/server/marketplaces";
import { mercadoPagoContext } from "./mercado-pago-accounts.server";
import { handleMercadoPagoWebhook } from "./mercado-pago-webhook.server";

type Supplier = Awaited<ReturnType<typeof createTestSupplierProduct>>;

/** The supplier's Mercado Pago account number, unique per run: notices find accounts by it. */
const PROVIDER_ACCOUNT = randomInt(100_000_000, 999_999_999);

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let storeId = "";
let supplier: Supplier;
/** A supplier with no Mercado Pago account, whose parcels the notices must never touch. */
let otherSupplier: Supplier;
let accountId = "";
/** The parcel of this test, its checkout and the payment id Mercado Pago gives it. */
let parcel: { paymentId: string; preferenceId: string };
let remotePaymentId = "";

async function connectAccount() {
  const account = await upsertSupplierPaymentAccount(database, {
    supplierId: supplier.supplierId,
    provider: "mercado_pago",
    userId: null,
    tokens: {
      accessTokenEnc: tokenCipher.encrypt("seller-token"),
      refreshTokenEnc: tokenCipher.encrypt("refresh"),
      expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
    },
    providerAccountId: String(PROVIDER_ACCOUNT),
  });
  return account;
}

/** A forwarded sale of the supplier's product whose parcel of R$ 59,90 (fee 3,00) is unpaid. */
async function seedParcel(owner: Supplier, options: { checkout: boolean }) {
  const [tenantId] = tenants.ids;
  if (tenantId === undefined) throw new Error("tenant missing");
  const [order] = await database
    .insert(orders)
    .values({
      tenantId,
      storeConnectionId: storeId,
      externalOrderId: randomUUID(),
      status: "paid",
      totalCents: 10_000,
      orderedAt: new Date(),
    })
    .returning();
  if (order === undefined) throw new Error("order not created");
  await database.insert(orderItems).values({
    tenantId,
    orderId: order.id,
    supplierProductId: owner.productId,
    title: "Camiseta",
    quantity: 2,
    unitPriceCents: 5000,
    unitCostCents: 2995,
  });
  await forwardOrder(database, tenantId, { orderId: order.id, address: testAddress, notes: "" });
  const [shipment] = await database
    .select({ id: orderShipments.id })
    .from(orderShipments)
    .where(eq(orderShipments.orderId, order.id));
  if (shipment === undefined) throw new Error("shipment not created");
  const payment = await startShipmentPayment(database, {
    shipmentId: shipment.id,
    supplierId: owner.supplierId,
    provider: "mercado_pago",
    amountCents: 5990,
    platformFeeCents: 300,
    platformFeeBasisPoints: 500,
    now: new Date(),
    reservedUntil: new Date(Date.now() + 60_000),
  });
  if (payment === null) throw new Error("parcel payment not started");
  const preferenceId = `${PROVIDER_ACCOUNT}-preference-${randomUUID()}`;
  if (options.checkout) {
    await savePaymentPreference(database, {
      paymentId: payment.id,
      preferenceId,
      checkoutUrl: "https://www.mercadopago.com.br/checkout/v1/redirect",
      checkoutExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
      amountCents: 5990,
      platformFeeCents: 300,
    });
  }
  return { paymentId: payment.id, preferenceId };
}

async function storedParcel() {
  const payment = await findShipmentPaymentById(database, parcel.paymentId);
  if (payment === null) throw new Error(`parcel payment ${parcel.paymentId} not found`);
  return payment;
}

async function storedAccount() {
  const [account] = await database
    .select()
    .from(supplierPaymentAccounts)
    .where(eq(supplierPaymentAccounts.id, accountId));
  if (account === undefined) throw new Error(`payment account ${accountId} not found`);
  return account;
}

function notice(
  input: {
    dataId?: string;
    bodyDataId?: string;
    type?: string;
    secret?: string;
    userId?: number;
  } = {},
): Request {
  const dataId = input.dataId ?? remotePaymentId;
  const body = JSON.stringify({
    type: input.type ?? "payment",
    action: "payment.updated",
    user_id: input.userId ?? PROVIDER_ACCOUNT,
    data: { id: input.bodyDataId ?? dataId },
  });
  const signature = mercadoPagoSignatureFor({
    secret: input.secret ?? "signature-secret",
    dataId,
    requestId: "request-1",
    ts: "1731250000",
  });
  return new Request(
    `https://app.sellbridge.test/api/webhooks/mercado-pago?data.id=${dataId}&type=payment`,
    {
      method: "POST",
      headers: { "x-signature": signature, "x-request-id": "request-1" },
      body,
    },
  );
}

function remotePayment(overrides: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      id: Number(remotePaymentId),
      status: "approved",
      external_reference: parcel.paymentId,
      date_approved: "2026-11-10T14:32:00.000-03:00",
      transaction_amount: 59.9,
      payment_type_id: "bank_transfer",
      currency_id: "BRL",
      collector_id: PROVIDER_ACCOUNT,
      fee_details: [
        { type: "mercadopago_fee", amount: 0.59, fee_payer: "collector" },
        { type: "application_fee", amount: 3, fee_payer: "collector" },
      ],
      ...overrides,
    }),
    { status: 200 },
  );
}

function merchantOrders(paymentIds: number[] = [Number(remotePaymentId)]) {
  return new Response(
    JSON.stringify({
      elements: [
        { preference_id: parcel.preferenceId, payments: paymentIds.map((id) => ({ id })) },
      ],
      next_offset: 1,
      total: 1,
    }),
    { status: 200 },
  );
}

const fetchMock = vi.fn<(...input: unknown[]) => Promise<Response>>();

/** Answers the payment read with `payment` and the checkout's merchant orders with `checkoutOrders`. */
function mercadoPagoAnswers(
  payment: () => Response,
  checkoutOrders: () => Response = merchantOrders,
): void {
  fetchMock.mockImplementation(async (url: unknown) => {
    if (String(url).includes("/merchant_orders/search")) {
      return checkoutOrders();
    }
    return payment();
  });
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  const [tenantId] = tenants.ids;
  if (tenantId === undefined) throw new Error("tenant missing");
  storeId = (await upsertStoreConnection(database, testStoreInput(tenantId, randomUUID()))).id;
  supplier = await createTestSupplierProduct(database, {
    sku: `MP-${randomUUID().slice(0, 6)}`,
    title: "Camiseta",
    costCents: 2995,
    suggestedPriceCents: 5000,
  });
  otherSupplier = await createTestSupplierProduct(database, {
    sku: `MP-OTHER-${randomUUID().slice(0, 6)}`,
    title: "Boné",
    costCents: 2995,
    suggestedPriceCents: 5000,
  });
});

beforeEach(async () => {
  vi.stubGlobal("fetch", fetchMock);
  accountId = (await connectAccount()).id;
  parcel = await seedParcel(supplier, { checkout: true });
  remotePaymentId = String(randomInt(100_000_000, 999_999_999));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

afterAll(async () => {
  await tenants.cleanup();
  // Shipments hold their supplier: the tenant (and its orders) goes first.
  await supplier.cleanup();
  await otherSupplier.cleanup();
  await database.$client.end();
});

describe("handleMercadoPagoWebhook", () => {
  it("records an approved payment read back with the supplier's token", async () => {
    mercadoPagoAnswers(() => remotePayment());

    const response = await handleMercadoPagoWebhook(notice());

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://api.mercadopago.test/v1/payments/${remotePaymentId}`,
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: "Bearer seller-token" }),
      }),
    );
    expect(await storedParcel()).toMatchObject({
      providerPaymentId: remotePaymentId,
      status: "approved",
      paymentMethod: "bank_transfer",
    });
  });

  it("records a payment from SellBridge's checkout that keeps SellBridge's fee", async () => {
    mercadoPagoAnswers(() => remotePayment());

    await handleMercadoPagoWebhook(notice());

    expect(fetchMock).toHaveBeenCalledWith(
      `https://api.mercadopago.test/merchant_orders/search?preference_id=${parcel.preferenceId}`,
      expect.anything(),
    );
    expect(await storedParcel()).toMatchObject({
      status: "approved",
      amountCents: 5990,
      platformFeeCents: 300,
      paidAt: expect.any(Date),
    });
  });

  it("records a notice delivered twice only once", async () => {
    mercadoPagoAnswers(() => remotePayment());
    await handleMercadoPagoWebhook(notice());
    const afterFirst = await storedParcel();

    const response = await handleMercadoPagoWebhook(notice());

    expect(response.status).toBe(200);
    expect(await storedParcel()).toEqual(afterFirst);
  });

  it("does not mark paid a payment of the right amount, account and currency without SellBridge's fee", async () => {
    mercadoPagoAnswers(() => remotePayment({ fee_details: [] }));

    const response = await handleMercadoPagoWebhook(notice());

    expect(response.status).toBe(200);
    expect(await storedParcel()).toMatchObject({ status: "pending", providerPaymentId: null });
  });

  it("does not mark paid a payment that keeps a smaller fee than the parcel's", async () => {
    mercadoPagoAnswers(() =>
      remotePayment({
        fee_details: [{ type: "application_fee", amount: 0.01, fee_payer: "collector" }],
      }),
    );

    await handleMercadoPagoWebhook(notice());

    expect(await storedParcel()).toMatchObject({ status: "pending", providerPaymentId: null });
  });

  it("does not mark paid a payment made outside SellBridge's checkout for the parcel", async () => {
    mercadoPagoAnswers(
      () => remotePayment(),
      () => merchantOrders([111]),
    );

    await handleMercadoPagoWebhook(notice());

    expect(await storedParcel()).toMatchObject({ status: "pending", providerPaymentId: null });
  });

  it("does not mark paid a payment for a parcel that never opened a checkout", async () => {
    parcel = await seedParcel(supplier, { checkout: false });
    mercadoPagoAnswers(() => remotePayment());

    await handleMercadoPagoWebhook(notice());

    expect(await storedParcel()).toMatchObject({
      preferenceId: null,
      status: "pending",
      providerPaymentId: null,
    });
  });

  it("records the refund of the payment already on the parcel even when its fee changed", async () => {
    await applyProviderPayment(database, {
      paymentId: parcel.paymentId,
      providerPaymentId: remotePaymentId,
      status: "approved",
      paymentMethod: "bank_transfer",
      approvedAt: new Date(),
    });
    mercadoPagoAnswers(() => remotePayment({ status: "refunded", fee_details: [] }));

    await handleMercadoPagoWebhook(notice());

    expect(await storedParcel()).toMatchObject({
      providerPaymentId: remotePaymentId,
      status: "refunded",
    });
  });

  it("refuses a notice with a wrong signature without calling Mercado Pago", async () => {
    const response = await handleMercadoPagoWebhook(notice({ secret: "forged" }));

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await storedParcel()).toMatchObject({ status: "pending", providerPaymentId: null });
  });

  it("does not mark paid a payment of another amount", async () => {
    mercadoPagoAnswers(() => remotePayment({ transaction_amount: 1 }));

    const response = await handleMercadoPagoWebhook(notice());

    expect(response.status).toBe(200);
    expect(await storedParcel()).toMatchObject({ status: "pending", providerPaymentId: null });
  });

  it("does not apply a payment made for another supplier's parcel", async () => {
    parcel = await seedParcel(otherSupplier, { checkout: true });
    // Everything else matches (amount, fee, account, checkout): only the supplier differs.
    mercadoPagoAnswers(() => remotePayment());

    await handleMercadoPagoWebhook(notice());

    expect(await storedParcel()).toMatchObject({
      supplierId: otherSupplier.supplierId,
      status: "pending",
      providerPaymentId: null,
    });
  });

  it("ignores a payment that names no parcel of SellBridge", async () => {
    fetchMock.mockImplementation(async () =>
      remotePayment({ external_reference: "order-of-another-shop" }),
    );

    const response = await handleMercadoPagoWebhook(notice());

    // Not a parcel id at all: looking it up in the database would fail with a 500.
    expect(response.status).toBe(200);
    expect(await storedParcel()).toMatchObject({ status: "pending", providerPaymentId: null });
  });

  it("does not mark paid a payment that went to another Mercado Pago account", async () => {
    mercadoPagoAnswers(() => remotePayment({ collector_id: 999 }));

    await handleMercadoPagoWebhook(notice());

    expect(await storedParcel()).toMatchObject({ status: "pending", providerPaymentId: null });
  });

  it("refuses a signed address whose body names another payment", async () => {
    const response = await handleMercadoPagoWebhook(notice({ bodyDataId: "111" }));

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 500 when Mercado Pago fails, so the notice comes again", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 503 }));

    const response = await handleMercadoPagoWebhook(notice());

    expect(response.status).toBe(500);
    expect(await storedParcel()).toMatchObject({ status: "pending", providerPaymentId: null });
    expect((await storedAccount()).status).toBe("connected");
  });

  it("ignores notices that are not about payments", async () => {
    const response = await handleMercadoPagoWebhook(notice({ type: "mp-connect" }));

    expect(response.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores a notice for an account no supplier has linked", async () => {
    const response = await handleMercadoPagoWebhook(notice({ userId: PROVIDER_ACCOUNT + 1 }));

    expect(response.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks Mercado Pago to retry a notice for a supplier whose account is in error", async () => {
    const account = await storedAccount();
    await markSupplierPaymentAccountError(database, {
      accountId,
      lastError: "token recusado",
      refreshTokenEnc: account.refreshTokenEnc,
    });

    const response = await handleMercadoPagoWebhook(notice());

    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await storedParcel()).toMatchObject({ status: "pending", providerPaymentId: null });
  });

  it("marks the account in error and asks for a retry when Mercado Pago refuses its token", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 401 }));

    const response = await handleMercadoPagoWebhook(notice());

    expect(response.status).toBe(503);
    // Marked only while it still holds the refresh token the failed read used.
    expect(await storedAccount()).toMatchObject({
      status: "error",
      lastError: expect.any(String),
    });
  });

  it("keeps the account linked when only a payment the buyer named cannot be read", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 401 }));
    const context = mercadoPagoContext();
    if (context === null) {
      throw new Error("Mercado Pago settings missing in the test environment");
    }

    const result = await syncMercadoPagoPayment(context, {
      account: await storedAccount(),
      providerPaymentId: "555",
      expectedPaymentId: parcel.paymentId,
    });

    expect(result).toEqual({ kind: "ignored", reason: "payment_unreadable" });
    expect((await storedAccount()).status).toBe("connected");
  });
});
