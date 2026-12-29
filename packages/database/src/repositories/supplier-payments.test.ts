import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { orderItems, orders, orderShipments, suppliers } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  createTestUsers,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { setDispatchCutoffSettings } from "./dispatch-cutoff.ts";
import { forwardOrder } from "./fulfillment.ts";
import { effectiveDispatchDeadlineAt } from "./shipment-timing.ts";
import { upsertStoreConnection } from "./stores.ts";
import {
  applyProviderPayment,
  consumePaymentOAuthState,
  createPaymentOAuthState,
  disconnectSupplierPaymentAccount,
  openCheckoutUrl,
  findPayableShipment,
  findShipmentPayment,
  findPaymentAccountsByProviderAccount,
  listShipmentPaymentCheckouts,
  listShipmentPaymentRefundCandidates,
  listShipmentPaymentsToReconcile,
  listSuppliersReceivingPayments,
  markShipmentPaymentChecked,
  markShipmentPaymentRefundFailed,
  markSupplierPaymentAccountError,
  releaseShipmentPaymentReservation,
  reopenShipmentCheckout,
  requestShipmentPaymentRefund,
  savePaymentPreference,
  startShipmentPayment,
  upsertSupplierPaymentAccount,
} from "./supplier-payments.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let storeId = "";

/** A forwarded sale of 2 shirts costing R$ 29,95 each; the order may carry shipping. */
async function forwardedShipmentId(
  shipping: { totalCents: number; sellerShippingCents: number | null } = {
    totalCents: 10_000,
    sellerShippingCents: null,
  },
): Promise<string> {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenants.tenantA,
      storeConnectionId: storeId,
      externalOrderId: randomUUID(),
      status: "paid",
      totalCents: shipping.totalCents,
      sellerShippingCents: shipping.sellerShippingCents,
      orderedAt: new Date(),
    })
    .returning();
  if (order === undefined) throw new Error("No order");
  await database.insert(orderItems).values({
    tenantId: tenants.tenantA,
    orderId: order.id,
    supplierProductId: supplier.productId,
    title: "Camiseta",
    quantity: 2,
    unitPriceCents: 5000,
    unitCostCents: 2995,
  });
  await forwardOrder(database, tenants.tenantA, {
    orderId: order.id,
    address: testAddress,
    notes: "",
  });
  const [shipment] = await database
    .select({ id: orderShipments.id })
    .from(orderShipments)
    .where(eq(orderShipments.orderId, order.id));
  if (shipment === undefined) throw new Error("No shipment");
  return shipment.id;
}

const RESERVATION_IN_MS = 60_000;

async function startPayment(shipmentId: string) {
  const payment = await startShipmentPayment(database, {
    shipmentId,
    supplierId: supplier.supplierId,
    provider: "mercado_pago",
    amountCents: 5990,
    platformFeeCents: 300,
    platformFeeBasisPoints: 500,
    now: new Date(),
    reservedUntil: new Date(Date.now() + RESERVATION_IN_MS),
  });
  if (payment === null) throw new Error("Payment not started");
  return payment;
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  users = await createTestUsers(database, 2);
  supplier = await createTestSupplierProduct(database, {
    sku: `PAY-${randomUUID().slice(0, 6)}`,
    title: "Camiseta",
    costCents: 2995,
    suggestedPriceCents: 5000,
  });
  storeId = (await upsertStoreConnection(database, testStoreInput(tenants.tenantA, randomUUID())))
    .id;
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
  await users.cleanup();
  await database.$client.end();
});

describe("payment OAuth state", () => {
  it("returns the supplier once, to the user who started it", async () => {
    const state = randomUUID();
    const [owner] = users.ids;
    if (owner === undefined) throw new Error("No user");
    await createPaymentOAuthState(database, {
      state,
      supplierId: supplier.supplierId,
      userId: owner,
      provider: "mercado_pago",
      ttlMilliseconds: 60_000,
    });

    const first = await consumePaymentOAuthState(database, {
      state,
      userId: owner,
      provider: "mercado_pago",
    });
    const second = await consumePaymentOAuthState(database, {
      state,
      userId: owner,
      provider: "mercado_pago",
    });

    expect(first).toEqual({ supplierId: supplier.supplierId });
    expect(second).toBeNull();
  });

  it("refuses the state to another user", async () => {
    const state = randomUUID();
    const [owner, other] = users.ids;
    if (owner === undefined || other === undefined) throw new Error("No users");
    await createPaymentOAuthState(database, {
      state,
      supplierId: supplier.supplierId,
      userId: owner,
      provider: "mercado_pago",
      ttlMilliseconds: 60_000,
    });

    const result = await consumePaymentOAuthState(database, {
      state,
      userId: other,
      provider: "mercado_pago",
    });

    expect(result).toBeNull();
  });
});

describe("supplier payment account", () => {
  it("receives payments while linked and stops once unlinked", async () => {
    await upsertSupplierPaymentAccount(database, {
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
      userId: null,
      tokens: { accessTokenEnc: "a", refreshTokenEnc: "r", expiresAt: new Date() },
      providerAccountId: "123456",
    });
    const linked = await listSuppliersReceivingPayments(database, {
      supplierIds: [supplier.supplierId],
      provider: "mercado_pago",
    });

    await disconnectSupplierPaymentAccount(database, {
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
    });
    const unlinked = await listSuppliersReceivingPayments(database, {
      supplierIds: [supplier.supplierId],
      provider: "mercado_pago",
    });
    const accounts = await findPaymentAccountsByProviderAccount(database, {
      provider: "mercado_pago",
      providerAccountId: "123456",
    });

    expect(linked.has(supplier.supplierId)).toBe(true);
    expect(unlinked.has(supplier.supplierId)).toBe(false);
    expect(
      accounts.find((account) => account.supplierId === supplier.supplierId)?.accessTokenEnc,
    ).toBeNull();
  });

  it("does not mark in error an account whose tokens were renewed in between", async () => {
    const account = await upsertSupplierPaymentAccount(database, {
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
      userId: null,
      tokens: { accessTokenEnc: "a2", refreshTokenEnc: "r2", expiresAt: new Date() },
      providerAccountId: "654321",
    });

    const marked = await markSupplierPaymentAccountError(database, {
      accountId: account.id,
      lastError: "refresh_refused",
      refreshTokenEnc: "r1",
    });
    const accounts = await findPaymentAccountsByProviderAccount(database, {
      provider: "mercado_pago",
      providerAccountId: "654321",
    });
    await disconnectSupplierPaymentAccount(database, {
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
    });

    expect(marked).toBe(false);
    expect(accounts.find((item) => item.id === account.id)?.status).toBe("connected");
  });
});

describe("payable shipment", () => {
  it("adds each item's cost times its quantity", async () => {
    const shipmentId = await forwardedShipmentId();

    const payable = await findPayableShipment(database, { tenantId: tenants.tenantA, shipmentId });

    expect(payable?.amountCents).toBe(5990);
    expect(payable?.payment).toBeNull();
  });

  it("charges only the products when the order carries shipping", async () => {
    const shipmentId = await forwardedShipmentId({ totalCents: 12_390, sellerShippingCents: 2390 });

    const payable = await findPayableShipment(database, { tenantId: tenants.tenantA, shipmentId });

    expect(payable?.amountCents).toBe(5990);
  });

  it("charges only the products when the shipping is free", async () => {
    const shipmentId = await forwardedShipmentId({ totalCents: 10_000, sellerShippingCents: 0 });

    const payable = await findPayableShipment(database, { tenantId: tenants.tenantA, shipmentId });

    expect(payable?.amountCents).toBe(5990);
  });

  it("is not found for another tenant", async () => {
    const shipmentId = await forwardedShipmentId();

    const payable = await findPayableShipment(database, { tenantId: tenants.tenantB, shipmentId });

    expect(payable).toBeNull();
  });
});

describe("shipment payment", () => {
  it("keeps the first approval when the notice repeats", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    const approvedAt = new Date("2026-11-10T17:32:00.000Z");

    await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-1",
      status: "approved",
      paymentMethod: "pix",
      approvedAt,
    });
    const repeated = await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-1",
      status: "approved",
      paymentMethod: "pix",
      approvedAt: new Date("2026-11-11T09:00:00.000Z"),
    });

    expect(repeated?.payment.status).toBe("approved");
    expect(repeated?.payment.paidAt?.toISOString()).toBe(approvedAt.toISOString());
  });

  it("does not turn a paid parcel back to pending on a late notice", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-2",
      status: "approved",
      paymentMethod: "pix",
      approvedAt: new Date(),
    });

    const late = await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-2",
      status: "pending",
      paymentMethod: "pix",
      approvedAt: null,
    });

    expect(late?.payment.status).toBe("approved");
  });

  it("does not start a new checkout for a paid parcel", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-3",
      status: "approved",
      paymentMethod: "credit_card",
      approvedAt: new Date(),
    });

    const again = await startShipmentPayment(database, {
      shipmentId,
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
      amountCents: 5990,
      platformFeeCents: 0,
      platformFeeBasisPoints: 0,
      now: new Date(),
      reservedUntil: new Date(Date.now() + RESERVATION_IN_MS),
    });

    expect(again).toBeNull();
  });

  it("restarts a rejected payment as pending with the same id", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-4",
      status: "rejected",
      paymentMethod: "credit_card",
      approvedAt: null,
    });

    const again = await startPayment(shipmentId);

    expect(again.id).toBe(payment.id);
    expect(again.status).toBe("pending");
  });

  it("does not open a second checkout while another request is creating one", async () => {
    const shipmentId = await forwardedShipmentId();
    await startPayment(shipmentId);

    const second = await startShipmentPayment(database, {
      shipmentId,
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
      amountCents: 5990,
      platformFeeCents: 300,
      platformFeeBasisPoints: 500,
      now: new Date(),
      reservedUntil: new Date(Date.now() + RESERVATION_IN_MS),
    });

    expect(second).toBeNull();
  });

  it("lets the reseller start over on an open checkout to pay another way", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await savePaymentPreference(database, {
      paymentId: payment.id,
      preferenceId: "pay_open",
      checkoutUrl: "https://asaas.test/i/open",
      checkoutExpiresAt: new Date(Date.now() + 60 * 60_000),
      amountCents: 5990,
      platformFeeCents: 300,
    });
    await reopenShipmentCheckout(database, { paymentId: payment.id, preferenceId: "pay_open" });

    const again = await startPayment(shipmentId);

    expect(again.id).toBe(payment.id);
    expect(again.checkoutUrl).toBeNull();
  });

  it("keeps a checkout another request opened since when freeing an older one", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await savePaymentPreference(database, {
      paymentId: payment.id,
      preferenceId: "pay_newer",
      checkoutUrl: "https://asaas.test/i/newer",
      checkoutExpiresAt: new Date(Date.now() + 60 * 60_000),
      amountCents: 5990,
      platformFeeCents: 300,
    });
    await reopenShipmentCheckout(database, { paymentId: payment.id, preferenceId: "pay_older" });

    const second = await startShipmentPayment(database, {
      shipmentId,
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
      amountCents: 5990,
      platformFeeCents: 300,
      platformFeeBasisPoints: 500,
      now: new Date(),
      reservedUntil: new Date(Date.now() + RESERVATION_IN_MS),
    });

    expect(second).toBeNull();
  });

  it("lets the reseller try again once a failed checkout is released", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await releaseShipmentPaymentReservation(database, payment.id);

    const again = await startPayment(shipmentId);

    expect(again.id).toBe(payment.id);
  });
});

function approve(paymentId: string, providerPaymentId: string) {
  return applyProviderPayment(database, {
    paymentId,
    providerPaymentId,
    status: "approved",
    paymentMethod: "pix",
    approvedAt: new Date(),
  });
}

describe("a second payment for the same parcel", () => {
  it("does not start a new checkout while a payment is under review", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-5",
      status: "in_process",
      paymentMethod: "credit_card",
      approvedAt: null,
    });

    const again = await startShipmentPayment(database, {
      shipmentId,
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
      amountCents: 5990,
      platformFeeCents: 0,
      platformFeeBasisPoints: 0,
      now: new Date(),
      reservedUntil: new Date(Date.now() + RESERVATION_IN_MS),
    });

    expect(again).toBeNull();
  });

  it("reports a second approval as a duplicate and keeps the first payment", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    await approve(payment.id, "p-6");

    const second = await approve(payment.id, "p-7");

    expect(second?.kind).toBe("duplicate");
    expect(second?.payment.providerPaymentId).toBe("p-6");
  });

  it("does not let the refund of another payment undo the paid one", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    await approve(payment.id, "p-8");

    const refund = await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-9",
      status: "refunded",
      paymentMethod: "pix",
      approvedAt: null,
    });

    expect(refund?.kind).toBe("unchanged");
    expect(refund?.payment.status).toBe("approved");
  });

  it("keeps the parcel locked while a later attempt of the same checkout is under review", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-20",
      status: "rejected",
      paymentMethod: "credit_card",
      approvedAt: null,
    });
    const retry = await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-21",
      status: "in_process",
      paymentMethod: "credit_card",
      approvedAt: null,
    });

    const again = await startShipmentPayment(database, {
      shipmentId,
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
      amountCents: 5990,
      platformFeeCents: 0,
      platformFeeBasisPoints: 0,
      now: new Date(),
      reservedUntil: new Date(Date.now() + RESERVATION_IN_MS),
    });

    expect(retry?.payment.providerPaymentId).toBe("p-21");
    expect(again).toBeNull();
  });

  it("keeps a rejected attempt on record when another attempt is rejected too", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-22",
      status: "in_process",
      paymentMethod: "credit_card",
      approvedAt: null,
    });

    const other = await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-23",
      status: "rejected",
      paymentMethod: "credit_card",
      approvedAt: null,
    });

    expect(other?.kind).toBe("unchanged");
    expect(other?.payment.status).toBe("in_process");
  });

  it("lets another approved attempt settle a rejected one", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: "p-10",
      status: "rejected",
      paymentMethod: "credit_card",
      approvedAt: null,
    });

    const approved = await approve(payment.id, "p-11");

    expect(approved?.kind).toBe("applied");
    expect(approved?.payment.providerPaymentId).toBe("p-11");
  });
});

describe("openCheckoutUrl", () => {
  const now = new Date("2026-11-10T17:00:00.000Z");
  const open = {
    status: "pending" as const,
    checkoutUrl: "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=1",
    checkoutExpiresAt: new Date("2026-11-10T17:20:00.000Z"),
  };

  it("reuses a pending checkout that still takes payments", async () => {
    const payment = await startPayment(await forwardedShipmentId());

    expect(openCheckoutUrl({ ...payment, ...open }, now)).toBe(open.checkoutUrl);
  });

  it("opens a new checkout once the old one expired", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    const expired = { ...payment, ...open, checkoutExpiresAt: new Date("2026-11-10T16:59:00Z") };

    expect(openCheckoutUrl(expired, now)).toBeNull();
  });
});

describe("payment fee", () => {
  it("keeps a paid parcel's fee when a later checkout carries another rate", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await approveWith(payment.id);

    const restarted = await startShipmentPayment(database, {
      shipmentId,
      supplierId: supplier.supplierId,
      provider: "asaas",
      amountCents: 5990,
      platformFeeCents: 240,
      platformFeeBasisPoints: 400,
      now: new Date(),
      reservedUntil: new Date(Date.now() + RESERVATION_IN_MS),
    });
    const kept = await findShipmentPayment(database, shipmentId);

    expect(restarted).toBeNull();
    expect(kept).toMatchObject({ platformFeeCents: 300, platformFeeBasisPoints: 500 });
  });
});

async function approveWith(
  paymentId: string,
  charged?: { amountCents: number; platformFeeCents: number; payerFeeCents: number },
) {
  return applyProviderPayment(database, {
    paymentId,
    providerPaymentId: `p-${randomUUID()}`,
    status: "approved",
    paymentMethod: "credit_card",
    approvedAt: new Date(),
    ...(charged === undefined ? {} : { charged }),
  });
}

async function saveCheckout(
  paymentId: string,
  charges: { amountCents: number; platformFeeCents: number; payerFeeCents?: number },
) {
  const preferenceId = `pref-${randomUUID()}`;
  await savePaymentPreference(database, {
    paymentId,
    preferenceId,
    checkoutUrl: "https://www.mercadopago.com.br/checkout/v1/redirect",
    checkoutExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
    ...charges,
  });
  return preferenceId;
}

describe("checkout history", () => {
  it("keeps every checkout of the parcel with what each one charged, the newest first", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    const first = await saveCheckout(payment.id, { amountCents: 5990, platformFeeCents: 300 });
    const second = await saveCheckout(payment.id, { amountCents: 6100, platformFeeCents: 61 });

    const checkouts = await listShipmentPaymentCheckouts(database, payment.id);

    expect(checkouts.map((checkout) => checkout.preferenceId)).toEqual([second, first]);
    expect(checkouts[1]).toMatchObject({ amountCents: 5990, platformFeeCents: 300 });
  });

  it("keeps the fee a checkout asked the reseller on top of the products", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    await saveCheckout(payment.id, {
      amountCents: 5690,
      platformFeeCents: 228,
      payerFeeCents: 166,
    });

    const checkouts = await listShipmentPaymentCheckouts(database, payment.id);

    expect(checkouts[0]).toMatchObject({ amountCents: 5690, payerFeeCents: 166 });
  });

  it("records what an older checkout charged when its payment settles the parcel", async () => {
    const payment = await startPayment(await forwardedShipmentId());

    const outcome = await approveWith(payment.id, {
      amountCents: 5000,
      platformFeeCents: 50,
      payerFeeCents: 99,
    });

    expect(outcome?.payment).toMatchObject({
      status: "approved",
      amountCents: 5000,
      platformFeeCents: 50,
      payerFeeCents: 99,
    });
  });
});

describe("listShipmentPaymentsToReconcile", () => {
  const RECHECK_FOR_IN_MS = 3 * 24 * 60 * 60 * 1000;

  async function reconcileIds(): Promise<string[]> {
    const rows = await listShipmentPaymentsToReconcile(database, {
      provider: "mercado_pago",
      now: new Date(),
      recheckForInMs: RECHECK_FOR_IN_MS,
      limit: 1000,
    });
    return rows.map((row) => row.id);
  }

  it("checks a payment under review and a recent unpaid checkout", async () => {
    const review = await startPayment(await forwardedShipmentId());
    await saveCheckout(review.id, { amountCents: 5990, platformFeeCents: 300 });
    await applyProviderPayment(database, {
      paymentId: review.id,
      providerPaymentId: `p-${randomUUID()}`,
      status: "in_process",
      paymentMethod: "credit_card",
      approvedAt: null,
    });
    const unpaid = await startPayment(await forwardedShipmentId());
    await saveCheckout(unpaid.id, { amountCents: 5990, platformFeeCents: 300 });

    const ids = await reconcileIds();

    expect(ids).toContain(review.id);
    expect(ids).toContain(unpaid.id);
  });

  it("leaves out paid parcels and checkouts closed long ago", async () => {
    const paid = await startPayment(await forwardedShipmentId());
    await saveCheckout(paid.id, { amountCents: 5990, platformFeeCents: 300 });
    await approveWith(paid.id);
    const old = await startPayment(await forwardedShipmentId());
    await savePaymentPreference(database, {
      paymentId: old.id,
      preferenceId: `pref-${randomUUID()}`,
      checkoutUrl: "https://www.mercadopago.com.br/checkout/v1/redirect",
      checkoutExpiresAt: new Date(Date.now() - RECHECK_FOR_IN_MS - 60_000),
      amountCents: 5990,
      platformFeeCents: 300,
    });

    const ids = await reconcileIds();

    expect(ids).not.toContain(paid.id);
    expect(ids).not.toContain(old.id);
  });

  it("reads the least recently checked first", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    await saveCheckout(payment.id, { amountCents: 5990, platformFeeCents: 300 });
    await markShipmentPaymentChecked(database, { paymentId: payment.id, now: new Date() });
    const fresh = await startPayment(await forwardedShipmentId());
    await saveCheckout(fresh.id, { amountCents: 5990, platformFeeCents: 300 });

    const ids = await reconcileIds();

    expect(ids.indexOf(fresh.id)).toBeLessThan(ids.indexOf(payment.id));
  });
});

async function candidateIds(): Promise<string[]> {
  const rows = await listShipmentPaymentRefundCandidates(database, {
    provider: "mercado_pago",
    limit: 1000,
  });
  return rows.map((row) => row.payment.id);
}

describe("refund of a paid parcel", () => {
  it("offers a paid parcel still with the supplier, with its timing", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await approveWith(payment.id);

    const rows = await listShipmentPaymentRefundCandidates(database, {
      provider: "mercado_pago",
      limit: 1000,
    });
    const candidate = rows.find((row) => row.payment.id === payment.id);

    expect(candidate?.timing.status).toBe("forwarded");
    expect(candidate?.timing.forwardedAt).toBeInstanceOf(Date);
    expect(candidate?.timing.dispatchWithinHours).toBe(48);
  });

  it("reads the cutoff date apart from the marketplace's own while the rule is on", async () => {
    const userId = users.ids[0] ?? "";
    const mockStoreId = storeId;
    storeId = (
      await upsertStoreConnection(database, {
        ...testStoreInput(tenants.tenantA, randomUUID()),
        marketplace: "mercado_livre",
      })
    ).id;
    const rule = { mercadoLivre: 0, shopee: 780, tiktokShop: 1080, userId };
    await setDispatchCutoffSettings(database, { ...rule, enabled: true, now: new Date(0) });
    try {
      const shipmentId = await forwardedShipmentId();
      const payment = await startPayment(shipmentId);
      await approveWith(payment.id);
      const [cutoff] = await database
        .select({ date: effectiveDispatchDeadlineAt })
        .from(orderShipments)
        .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
        .where(eq(orderShipments.id, shipmentId));

      const rows = await listShipmentPaymentRefundCandidates(database, {
        provider: "mercado_pago",
        limit: 1000,
      });
      const candidate = rows.find((row) => row.payment.id === payment.id);

      expect(cutoff?.date).toBeInstanceOf(Date);
      expect(candidate?.timing.dispatchDeadlineAt).toBeNull();
      expect(candidate?.timing.shownDeadlineAt).toEqual(cutoff?.date);
    } finally {
      storeId = mockStoreId;
      await setDispatchCutoffSettings(database, { ...rule, enabled: false, now: new Date() });
    }
  });

  it("does not offer an unpaid parcel or a shipped one", async () => {
    const unpaid = await startPayment(await forwardedShipmentId());
    const shippedId = await forwardedShipmentId();
    const shipped = await startPayment(shippedId);
    await approveWith(shipped.id);
    await database
      .update(orderShipments)
      .set({ status: "shipped" })
      .where(eq(orderShipments.id, shippedId));

    const ids = await candidateIds();

    expect(ids).not.toContain(unpaid.id);
    expect(ids).not.toContain(shipped.id);
  });

  it("keeps the first reason and date when the refund is asked again", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    await approveWith(payment.id);
    const firstAt = new Date("2026-11-15T10:00:00.000Z");

    await requestShipmentPaymentRefund(database, {
      paymentId: payment.id,
      reason: "cancelled",
      now: firstAt,
    });
    const again = await requestShipmentPaymentRefund(database, {
      paymentId: payment.id,
      reason: "not_dispatched",
      now: new Date("2026-11-15T10:05:00.000Z"),
    });

    expect(again?.refundReason).toBe("cancelled");
    expect(again?.refundRequestedAt?.toISOString()).toBe(firstAt.toISOString());
  });

  it("does not ask for a late refund once the buyer asked to cancel, until it is decided", async () => {
    const shipmentId = await forwardedShipmentId();
    const payment = await startPayment(shipmentId);
    await approveWith(payment.id);
    const [parcel] = await database
      .select({ orderId: orderShipments.orderId })
      .from(orderShipments)
      .where(eq(orderShipments.id, shipmentId));
    if (parcel === undefined) throw new Error("No parcel");
    const ask = async () =>
      requestShipmentPaymentRefund(database, {
        paymentId: payment.id,
        reason: "not_dispatched",
        now: new Date(),
      });
    const setRequest = async (cancelRequestedAt: Date | null) =>
      database.update(orders).set({ cancelRequestedAt }).where(eq(orders.id, parcel.orderId));

    await setRequest(new Date());
    const whileOpen = await ask();
    await setRequest(null);
    const onceDecided = await ask();

    expect(whileOpen).toBeNull();
    expect(onceDecided?.refundRequestedAt).toBeInstanceOf(Date);
  });

  it("does not ask to refund a parcel that is not paid", async () => {
    const payment = await startPayment(await forwardedShipmentId());

    const refund = await requestShipmentPaymentRefund(database, {
      paymentId: payment.id,
      reason: "cancelled",
      now: new Date(),
    });

    expect(refund).toBeNull();
  });

  it("reports a refused refund once and stops offering the parcel", async () => {
    const payment = await startPayment(await forwardedShipmentId());
    await approveWith(payment.id);

    const first = await markShipmentPaymentRefundFailed(database, {
      paymentId: payment.id,
      error: "refused",
      now: new Date(),
    });
    const second = await markShipmentPaymentRefundFailed(database, {
      paymentId: payment.id,
      error: "refused",
      now: new Date(),
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(await candidateIds()).not.toContain(payment.id);
  });
});
