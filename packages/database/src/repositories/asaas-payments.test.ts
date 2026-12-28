import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  orderItems,
  orders,
  orderShipments,
  platformSettings,
  returnClaims,
  shipmentEvents,
  shipmentPayments,
  supplierApprovals,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  createTestUsers,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import {
  countConfirmedDeliveries,
  findSupplierKnownDocuments,
  findSupplierPaymentChoice,
  getNewSupplierRule,
  saveAsaasAccount,
  saveOwnAsaasAccount,
  saveShipmentPaymentEscrow,
  saveSupplierPaymentChoice,
  setNewSupplierRule,
  setPaymentAccountReview,
} from "./asaas-payments.ts";
import { forwardOrder } from "./fulfillment.ts";
import {
  claimEscrowRelease,
  claimReturnRefund,
  listHeldPayments,
  markEscrowReleased,
  markReturnRefunded,
  markReturnRefundRefused,
  recordTeamDecision,
} from "./held-payments.ts";
import { upsertStoreConnection } from "./stores.ts";
import {
  applyProviderPayment,
  closeShipmentCheckout,
  findSupplierPaymentAccount,
  listOpenCheckoutsOnUnpayableParcels,
  listShipmentPaymentRefundCandidates,
  listShipmentPaymentsToReconcile,
  savePaymentPreference,
  startShipmentPayment,
} from "./supplier-payments.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let storeId = "";
let ownerId = "";
let previousRule: { protection: boolean; deliveries: number } | null = null;

const HOUR_IN_MS = 60 * 60 * 1000;

async function forwardedShipmentId(): Promise<string> {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenants.tenantA,
      storeConnectionId: storeId,
      externalOrderId: randomUUID(),
      status: "paid",
      totalCents: 10_000,
      orderedAt: new Date(),
    })
    .returning();
  if (order === undefined) throw new Error("No order");
  await database.insert(orderItems).values({
    tenantId: tenants.tenantA,
    orderId: order.id,
    supplierProductId: supplier.productId,
    title: "Camiseta",
    quantity: 1,
    unitPriceCents: 5000,
    unitCostCents: 3000,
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

/** A parcel paid through a charge of the given provider, its money held when `escrow` is set. */
async function paidParcel(provider: "asaas" | "mercado_pago", escrow = true) {
  const shipmentId = await forwardedShipmentId();
  const payment = await startShipmentPayment(database, {
    shipmentId,
    supplierId: supplier.supplierId,
    provider,
    amountCents: 3000,
    platformFeeCents: 30,
    platformFeeBasisPoints: 100,
    now: new Date(),
    reservedUntil: new Date(Date.now() + 60_000),
  });
  if (payment === null) throw new Error("Payment not started");
  const chargeId = `pay_${randomUUID()}`;
  await savePaymentPreference(database, {
    paymentId: payment.id,
    preferenceId: chargeId,
    checkoutUrl: "https://asaas.test/i/1",
    checkoutExpiresAt: new Date(Date.now() + 24 * HOUR_IN_MS),
    amountCents: 3000,
    platformFeeCents: 30,
  });
  await applyProviderPayment(database, {
    paymentId: payment.id,
    providerPaymentId: chargeId,
    status: "approved",
    paymentMethod: "PIX",
    approvedAt: new Date(),
  });
  if (escrow) {
    await saveShipmentPaymentEscrow(database, {
      paymentId: payment.id,
      escrowId: `esc_${randomUUID()}`,
      escrowStatus: "active",
      escrowExpiresAt: new Date(Date.now() + 30 * 24 * HOUR_IN_MS),
    });
  }
  return { shipmentId, paymentId: payment.id, chargeId };
}

async function heldIds(): Promise<string[]> {
  const held = await listHeldPayments(database, { limit: 1000 });
  return held.map((row) => row.payment.id);
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  users = await createTestUsers(database, 1);
  ownerId = users.ids[0] ?? "";
  supplier = await createTestSupplierProduct(database, {
    sku: `ASA-${randomUUID().slice(0, 6)}`,
    title: "Camiseta",
    costCents: 3000,
    suggestedPriceCents: 5000,
  });
  storeId = (await upsertStoreConnection(database, testStoreInput(tenants.tenantA, randomUUID())))
    .id;
  const [settings] = await database.select().from(platformSettings);
  previousRule =
    settings === undefined
      ? null
      : { protection: settings.newSupplierProtection, deliveries: settings.newSupplierDeliveries };
});

afterAll(async () => {
  if (previousRule !== null) {
    await database.update(platformSettings).set({
      newSupplierProtection: previousRule.protection,
      newSupplierDeliveries: previousRule.deliveries,
    });
  }
  await tenants.cleanup();
  await supplier.cleanup();
  await users.cleanup();
  await database.$client.end();
});

describe("Asaas account", () => {
  it("saves the wallet and waits for Asaas's review, replacing an older account", async () => {
    await saveAsaasAccount(database, {
      supplierId: supplier.supplierId,
      userId: ownerId,
      providerAccountId: "acc_old",
      walletId: "wallet_old",
      apiKeyEnc: "old-key",
    });

    const saved = await saveAsaasAccount(database, {
      supplierId: supplier.supplierId,
      userId: ownerId,
      providerAccountId: "acc_new",
      walletId: "wallet_new",
      apiKeyEnc: "new-key",
    });

    expect(saved).toMatchObject({
      provider: "asaas",
      providerAccountId: "acc_new",
      walletId: "wallet_new",
      accessTokenEnc: "new-key",
      reviewStatus: "pending",
      status: "connected",
    });
  });

  it("records Asaas's approval of the documents", async () => {
    const account = await saveAsaasAccount(database, {
      supplierId: supplier.supplierId,
      userId: ownerId,
      providerAccountId: "acc_review",
      walletId: "wallet_review",
      apiKeyEnc: "key",
    });

    await setPaymentAccountReview(database, { accountId: account.id, reviewStatus: "approved" });

    const read = await findSupplierPaymentAccount(database, {
      supplierId: supplier.supplierId,
      provider: "asaas",
    });
    expect(read?.reviewStatus).toBe("approved");
  });

  it("connects the supplier's own account with its key, ready to charge", async () => {
    const saved = await saveOwnAsaasAccount(database, {
      supplierId: supplier.supplierId,
      userId: ownerId,
      accessTokenEnc: "own-key",
      walletId: "wallet_own",
    });

    expect(saved).toMatchObject({
      ownAccount: true,
      accessTokenEnc: "own-key",
      walletId: "wallet_own",
      providerAccountId: null,
      reviewStatus: "approved",
      status: "connected",
      lastError: null,
    });
  });
});

describe("findSupplierKnownDocuments", () => {
  it("knows no CNPJ of a supplier without invoice data or sign-up check", async () => {
    expect(await findSupplierKnownDocuments(database, supplier.supplierId)).toEqual([]);
  });

  it("reads the CNPJ of the sign-up check, digits only", async () => {
    await database
      .insert(supplierApprovals)
      .values({ supplierId: supplier.supplierId, cnpj: "12.345.678/0001-90" });

    expect(await findSupplierKnownDocuments(database, supplier.supplierId)).toEqual([
      "12345678000190",
    ]);
  });
});

describe("supplier payment choice", () => {
  it("is null until chosen, then keeps the latest choice", async () => {
    const before = await findSupplierPaymentChoice(database, supplier.supplierId);
    await saveSupplierPaymentChoice(database, {
      supplierId: supplier.supplierId,
      provider: "asaas",
      userId: ownerId,
    });
    await saveSupplierPaymentChoice(database, {
      supplierId: supplier.supplierId,
      provider: "mercado_pago",
      userId: ownerId,
    });

    const after = await findSupplierPaymentChoice(database, supplier.supplierId);

    expect(before).toBeNull();
    expect(after).toBe("mercado_pago");
  });
});

describe("new supplier rule", () => {
  it("saves whether it is on and how many deliveries it asks for", async () => {
    await setNewSupplierRule(database, { enabled: true, deliveries: 7, userId: ownerId });

    const rule = await getNewSupplierRule(database);

    expect(rule).toEqual({ enabled: true, deliveries: 7 });
  });

  it("refuses zero deliveries", async () => {
    const saving = setNewSupplierRule(database, { enabled: true, deliveries: 0, userId: ownerId });

    await expect(saving).rejects.toThrow("Failed query");
  });
});

describe("countConfirmedDeliveries", () => {
  it("counts only the supplier's delivered parcels", async () => {
    const before = await countConfirmedDeliveries(database, supplier.supplierId);
    const delivered = await forwardedShipmentId();
    await forwardedShipmentId();
    await database
      .update(orderShipments)
      .set({ status: "delivered" })
      .where(eq(orderShipments.id, delivered));

    const after = await countConfirmedDeliveries(database, supplier.supplierId);

    expect(after).toBe(before + 1);
  });
});

async function closedClaim(
  shipmentId: string,
  closed: {
    status: "credited" | "refused";
    creditedCents: number | null;
    supplierOwesShippingCents?: number;
  },
): Promise<string> {
  const [shipment] = await database
    .select({ orderId: orderShipments.orderId })
    .from(orderShipments)
    .where(eq(orderShipments.id, shipmentId));
  const [claim] = await database
    .insert(returnClaims)
    .values({
      shipmentId,
      orderId: shipment?.orderId ?? "",
      sellerTenantId: tenants.tenantA,
      supplierId: supplier.supplierId,
      supplierCostCents: 3000,
      status: closed.status,
      creditedCents: closed.creditedCents,
      supplierOwesShippingCents: closed.supplierOwesShippingCents ?? 0,
    })
    .returning({ id: returnClaims.id });
  if (claim === undefined) {
    throw new Error("return claim was not created");
  }
  return claim.id;
}

describe("listHeldPayments", () => {
  it("lists a held Asaas payment with its first delivery and an open return claim", async () => {
    const { shipmentId, paymentId } = await paidParcel("asaas");
    const firstDelivery = new Date(Date.now() - 10 * 24 * HOUR_IN_MS);
    await database
      .update(orderShipments)
      .set({ status: "delivered" })
      .where(eq(orderShipments.id, shipmentId));
    await database.insert(shipmentEvents).values([
      { shipmentId, status: "delivered", actor: "Mercado Livre", createdAt: firstDelivery },
      { shipmentId, status: "delivered", actor: "Revendedor", createdAt: new Date() },
    ]);
    const [shipment] = await database
      .select({ orderId: orderShipments.orderId })
      .from(orderShipments)
      .where(eq(orderShipments.id, shipmentId));
    await database.insert(returnClaims).values({
      shipmentId,
      orderId: shipment?.orderId ?? "",
      sellerTenantId: tenants.tenantA,
      supplierId: supplier.supplierId,
      supplierCostCents: 3000,
    });

    const held = await listHeldPayments(database, { limit: 1000 });

    const row = held.find((candidate) => candidate.payment.id === paymentId);
    expect(row).toMatchObject({
      shipmentStatus: "delivered",
      deliveredAt: firstDelivery,
      hasOpenReturnClaim: true,
    });
  });

  it("keeps holding a payment whose return ended with the supplier owing the reseller", async () => {
    const { shipmentId, paymentId } = await paidParcel("asaas");
    await closedClaim(shipmentId, { status: "credited", creditedCents: 3000 });

    const held = await listHeldPayments(database, { limit: 1000 });

    const row = held.find((candidate) => candidate.payment.id === paymentId);
    expect(row?.hasOpenReturnClaim).toBe(true);
  });

  it("stops holding a payment whose return the supplier refused", async () => {
    const { shipmentId, paymentId } = await paidParcel("asaas");
    await closedClaim(shipmentId, { status: "refused", creditedCents: null });

    const held = await listHeldPayments(database, { limit: 1000 });

    const row = held.find((candidate) => candidate.payment.id === paymentId);
    expect(row?.hasOpenReturnClaim).toBe(false);
  });

  it("stops holding a payment whose return ended with nothing owed", async () => {
    const { shipmentId, paymentId } = await paidParcel("asaas");
    await closedClaim(shipmentId, { status: "credited", creditedCents: null });

    const held = await listHeldPayments(database, { limit: 1000 });

    const row = held.find((candidate) => candidate.payment.id === paymentId);
    expect(row?.hasOpenReturnClaim).toBe(false);
  });

  it("reads what the supplier owes for a return closed with a credit", async () => {
    const { shipmentId, paymentId } = await paidParcel("asaas");
    const claimId = await closedClaim(shipmentId, {
      status: "credited",
      creditedCents: 3000,
      supplierOwesShippingCents: 1200,
    });

    const held = await listHeldPayments(database, { limit: 1000 });

    const row = held.find((candidate) => candidate.payment.id === paymentId);
    expect(row?.returnCredit).toEqual({
      claimId,
      owedCents: 4200,
      refundRequestedAt: null,
      refundRefusedAt: null,
    });
  });

  it("reads no debt for a return the supplier refused", async () => {
    const { shipmentId, paymentId } = await paidParcel("asaas");
    await closedClaim(shipmentId, { status: "refused", creditedCents: null });

    const held = await listHeldPayments(database, { limit: 1000 });

    const row = held.find((candidate) => candidate.payment.id === paymentId);
    expect(row?.returnCredit).toBeNull();
  });

  it("lets the money follow the usual rule once the return's debt was refunded", async () => {
    const { shipmentId, paymentId } = await paidParcel("asaas");
    const claimId = await closedClaim(shipmentId, { status: "credited", creditedCents: 3000 });
    await markReturnRefunded(database, { claimId, now: new Date() });

    const held = await listHeldPayments(database, { limit: 1000 });

    const row = held.find((candidate) => candidate.payment.id === paymentId);
    expect(row).toMatchObject({ returnCredit: null, hasOpenReturnClaim: false });
  });

  it("lists a card payment Asaas does not hold yet", async () => {
    const { paymentId } = await paidParcel("asaas", false);

    expect(await heldIds()).toContain(paymentId);
  });

  it("leaves out Mercado Pago payments and released money", async () => {
    const mercadoPago = await paidParcel("mercado_pago");
    const released = await paidParcel("asaas");
    await markEscrowReleased(database, { paymentId: released.paymentId, now: new Date() });

    const ids = await heldIds();

    expect(ids).not.toContain(mercadoPago.paymentId);
    expect(ids).not.toContain(released.paymentId);
  });
});

async function owedClaim(): Promise<string> {
  const { shipmentId } = await paidParcel("asaas");
  return closedClaim(shipmentId, { status: "credited", creditedCents: 3000 });
}

describe("claimReturnRefund", () => {
  const RETRY_AFTER_IN_MS = HOUR_IN_MS;

  it("claims the refund of a return's debt once, keeping the amount asked", async () => {
    const claimId = await owedClaim();
    const now = new Date();

    const first = await claimReturnRefund(database, {
      claimId,
      refundCents: 3000,
      now,
      retryAfterInMs: RETRY_AFTER_IN_MS,
    });
    const second = await claimReturnRefund(database, {
      claimId,
      refundCents: 3000,
      now,
      retryAfterInMs: RETRY_AFTER_IN_MS,
    });

    expect([first, second]).toEqual([true, false]);
    const [saved] = await database
      .select({ cents: returnClaims.heldRefundCents, at: returnClaims.heldRefundRequestedAt })
      .from(returnClaims)
      .where(eq(returnClaims.id, claimId));
    expect(saved).toEqual({ cents: 3000, at: now });
  });

  it("claims it again once a request Asaas never confirmed is old", async () => {
    const claimId = await owedClaim();
    const askedAt = new Date(Date.now() - 2 * HOUR_IN_MS);
    await claimReturnRefund(database, {
      claimId,
      refundCents: 3000,
      now: askedAt,
      retryAfterInMs: RETRY_AFTER_IN_MS,
    });

    const again = await claimReturnRefund(database, {
      claimId,
      refundCents: 3000,
      now: new Date(),
      retryAfterInMs: RETRY_AFTER_IN_MS,
    });

    expect(again).toBe(true);
  });

  it("never claims a refund already taken", async () => {
    const claimId = await owedClaim();
    await markReturnRefunded(database, { claimId, now: new Date() });

    const claimed = await claimReturnRefund(database, {
      claimId,
      refundCents: 3000,
      now: new Date(),
      retryAfterInMs: RETRY_AFTER_IN_MS,
    });

    expect(claimed).toBe(false);
  });

  it("tells the team once of a refused refund and never claims it again", async () => {
    const claimId = await owedClaim();

    const first = await markReturnRefundRefused(database, { claimId, now: new Date() });
    const second = await markReturnRefundRefused(database, { claimId, now: new Date() });
    const claimed = await claimReturnRefund(database, {
      claimId,
      refundCents: 3000,
      now: new Date(),
      retryAfterInMs: RETRY_AFTER_IN_MS,
    });

    expect([first, second, claimed]).toEqual([true, false, false]);
  });
});

describe("claimEscrowRelease", () => {
  it("claims a release once", async () => {
    const { paymentId } = await paidParcel("asaas");
    const now = new Date();

    const first = await claimEscrowRelease(database, {
      paymentId,
      now,
      retryAfterInMs: HOUR_IN_MS,
    });
    const second = await claimEscrowRelease(database, {
      paymentId,
      now,
      retryAfterInMs: HOUR_IN_MS,
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
  });

  it("claims again a release that never reached Asaas after the retry delay", async () => {
    const { paymentId } = await paidParcel("asaas");
    const now = new Date();
    await claimEscrowRelease(database, { paymentId, now, retryAfterInMs: HOUR_IN_MS });

    const later = new Date(now.getTime() + HOUR_IN_MS + 1);
    const retried = await claimEscrowRelease(database, {
      paymentId,
      now: later,
      retryAfterInMs: HOUR_IN_MS,
    });

    expect(retried).toBe(true);
  });

  it("does not claim money already being refunded", async () => {
    const { paymentId } = await paidParcel("asaas");
    await database
      .update(shipmentPayments)
      .set({ refundRequestedAt: new Date(), refundReason: "cancelled" })
      .where(eq(shipmentPayments.id, paymentId));

    const claimed = await claimEscrowRelease(database, {
      paymentId,
      now: new Date(),
      retryAfterInMs: HOUR_IN_MS,
    });

    expect(claimed).toBe(false);
  });
});

describe("recordTeamDecision", () => {
  it("records the team's choice once", async () => {
    const { paymentId } = await paidParcel("asaas");
    const now = new Date();

    const first = await recordTeamDecision(database, {
      paymentId,
      decision: "refund",
      userId: ownerId,
      now,
    });
    const second = await recordTeamDecision(database, {
      paymentId,
      decision: "release",
      userId: ownerId,
      now,
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
  });

  it("refuses a decision once the money was released", async () => {
    const { paymentId } = await paidParcel("asaas");
    await markEscrowReleased(database, { paymentId, now: new Date() });

    const decided = await recordTeamDecision(database, {
      paymentId,
      decision: "refund",
      userId: ownerId,
      now: new Date(),
    });

    expect(decided).toBe(false);
  });
});

describe("Mercado Pago jobs and Asaas payments", () => {
  it("never hands an Asaas payment to the Mercado Pago reconcile or refund jobs", async () => {
    const { paymentId, shipmentId } = await paidParcel("asaas");
    await database
      .update(orderShipments)
      .set({ status: "cancelled" })
      .where(eq(orderShipments.id, shipmentId));

    const reconcile = await listShipmentPaymentsToReconcile(database, {
      provider: "mercado_pago",
      now: new Date(),
      recheckForInMs: 3 * 24 * HOUR_IN_MS,
      limit: 1000,
    });
    const refunds = await listShipmentPaymentRefundCandidates(database, {
      provider: "mercado_pago",
      limit: 1000,
    });

    expect(reconcile.map((row) => row.id)).not.toContain(paymentId);
    expect(refunds.map((row) => row.payment.id)).not.toContain(paymentId);
  });
});

describe("an Asaas card dispute", () => {
  it("returns the parcel to paid when the supplier wins the dispute", async () => {
    const { paymentId, chargeId } = await paidParcel("asaas");
    const dispute = { paymentId, providerPaymentId: chargeId, paymentMethod: "CREDIT_CARD" };
    await applyProviderPayment(database, { ...dispute, status: "charged_back", approvedAt: null });

    const outcome = await applyProviderPayment(database, {
      ...dispute,
      status: "approved",
      approvedAt: new Date(),
    });

    expect(outcome?.payment.status).toBe("approved");
    expect(await heldIds()).toContain(paymentId);
  });

  it("keeps a Mercado Pago chargeback final", async () => {
    const { paymentId, chargeId } = await paidParcel("mercado_pago", false);
    const dispute = { paymentId, providerPaymentId: chargeId, paymentMethod: "credit_card" };
    await applyProviderPayment(database, { ...dispute, status: "charged_back", approvedAt: null });

    const outcome = await applyProviderPayment(database, {
      ...dispute,
      status: "approved",
      approvedAt: new Date(),
    });

    expect(outcome?.payment.status).toBe("charged_back");
  });
});

async function payAgain(paymentId: string) {
  return applyProviderPayment(database, {
    paymentId,
    providerPaymentId: `pay_second_${randomUUID()}`,
    status: "approved",
    paymentMethod: "PIX",
    approvedAt: new Date(),
  });
}

describe("a second paid charge", () => {
  it.each(["refunded", "charged_back"] as const)(
    "is a duplicate that keeps the first charge on record once that one was %s",
    async (status) => {
      const { paymentId, chargeId } = await paidParcel("asaas");
      const first = { paymentId, providerPaymentId: chargeId, paymentMethod: "CREDIT_CARD" };
      await applyProviderPayment(database, { ...first, status, approvedAt: null });

      const outcome = await payAgain(paymentId);

      expect(outcome?.kind).toBe("duplicate");
      expect(outcome?.payment).toMatchObject({ status, providerPaymentId: chargeId });
    },
  );
});

async function openCheckout(orderStatus: (typeof orders.$inferSelect)["status"]) {
  const shipmentId = await forwardedShipmentId();
  const payment = await startShipmentPayment(database, {
    shipmentId,
    supplierId: supplier.supplierId,
    provider: "asaas",
    amountCents: 3000,
    platformFeeCents: 30,
    platformFeeBasisPoints: 100,
    now: new Date(),
    reservedUntil: new Date(Date.now() + 60_000),
  });
  if (payment === null) throw new Error("Payment not started");
  const chargeId = `pay_${randomUUID()}`;
  await savePaymentPreference(database, {
    paymentId: payment.id,
    preferenceId: chargeId,
    checkoutUrl: "https://asaas.test/i/1",
    checkoutExpiresAt: new Date(Date.now() + 24 * HOUR_IN_MS),
    amountCents: 3000,
    platformFeeCents: 30,
  });
  const [shipment] = await database
    .select({ orderId: orderShipments.orderId })
    .from(orderShipments)
    .where(eq(orderShipments.id, shipmentId));
  if (shipment === undefined) throw new Error("No shipment");
  await database.update(orders).set({ status: orderStatus }).where(eq(orders.id, shipment.orderId));
  return { paymentId: payment.id, chargeId, shipmentId };
}

async function listedIds(): Promise<string[]> {
  const rows = await listOpenCheckoutsOnUnpayableParcels(database, {
    provider: "asaas",
    limit: 1000,
  });
  return rows.map((row) => row.id);
}

describe("open checkouts on orders that may no longer be paid", () => {
  it("lists the open checkout of an order sent back to pending, cancelled or returned", async () => {
    const pending = await openCheckout("pending");
    const cancelled = await openCheckout("cancelled");
    const returned = await openCheckout("returned");

    const ids = await listedIds();

    expect(ids).toEqual(
      expect.arrayContaining([pending.paymentId, cancelled.paymentId, returned.paymentId]),
    );
  });

  it("leaves the open checkout of a paid order alone", async () => {
    const paid = await openCheckout("paid");

    expect(await listedIds()).not.toContain(paid.paymentId);
  });

  it.each(["cancelled", "returned", "not_delivered"] as const)(
    "lists the open checkout of a %s parcel whose order goes on",
    async (status) => {
      const { paymentId, shipmentId } = await openCheckout("paid");
      await database
        .update(orderShipments)
        .set({ status })
        .where(eq(orderShipments.id, shipmentId));

      expect(await listedIds()).toContain(paymentId);
    },
  );

  it("stops listing the checkout once it is taken back, and lets a new one start", async () => {
    const { paymentId, chargeId } = await openCheckout("cancelled");

    await closeShipmentCheckout(database, { paymentId, preferenceId: chargeId });

    expect(await listedIds()).not.toContain(paymentId);
    const [row] = await database
      .select({
        checkoutUrl: shipmentPayments.checkoutUrl,
        checkoutExpiresAt: shipmentPayments.checkoutExpiresAt,
        status: shipmentPayments.status,
      })
      .from(shipmentPayments)
      .where(eq(shipmentPayments.id, paymentId));
    expect(row).toEqual({ checkoutUrl: null, checkoutExpiresAt: null, status: "pending" });
  });

  it("never takes back a checkout another request opened since", async () => {
    const { paymentId } = await openCheckout("cancelled");

    await closeShipmentCheckout(database, { paymentId, preferenceId: "pay_older" });

    expect(await listedIds()).toContain(paymentId);
  });
});

const MINUTE_IN_MS = 60_000;

function minutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * MINUTE_IN_MS);
}

async function heldIdsCheckedBefore(checkedBefore: Date): Promise<string[]> {
  const held = await listHeldPayments(database, { limit: 1000, checkedBefore });
  return held.map((row) => row.payment.id);
}

async function setPayment(
  paymentId: string,
  values: Partial<typeof shipmentPayments.$inferInsert>,
) {
  await database.update(shipmentPayments).set(values).where(eq(shipmentPayments.id, paymentId));
}

/** An Asaas parcel whose charge is open and unpaid, created that many minutes ago. */
async function unpaidParcel(createdMinutesAgo: number): Promise<string> {
  const { paymentId } = await paidParcel("asaas", false);
  await setPayment(paymentId, {
    status: "pending",
    providerPaymentId: null,
    createdAt: minutesAgo(createdMinutesAgo),
  });
  return paymentId;
}

async function reconcileIdsSpaced(): Promise<string[]> {
  const rows = await listShipmentPaymentsToReconcile(database, {
    provider: "asaas",
    now: new Date(),
    recheckForInMs: 3 * 24 * HOUR_IN_MS,
    limit: 1000,
    spacing: { checkedBefore: minutesAgo(60), freshSince: minutesAgo(60) },
  });
  return rows.map((row) => row.id);
}

describe("spacing the Asaas re-reads", () => {
  it("leaves a held payment read in the last hour for a later round", async () => {
    const recent = await paidParcel("asaas");
    const stale = await paidParcel("asaas");
    await setPayment(recent.paymentId, { checkedAt: minutesAgo(10) });
    await setPayment(stale.paymentId, { checkedAt: minutesAgo(120) });

    const ids = await heldIdsCheckedBefore(minutesAgo(60));

    expect(ids).not.toContain(recent.paymentId);
    expect(ids).toContain(stale.paymentId);
  });

  it("reads a held payment again at once when the team decided on it after the last read", async () => {
    const { paymentId } = await paidParcel("asaas");
    await setPayment(paymentId, {
      checkedAt: minutesAgo(10),
      teamDecision: "release",
      teamDecisionAt: minutesAgo(5),
    });

    const ids = await heldIdsCheckedBefore(minutesAgo(60));

    expect(ids).toContain(paymentId);
  });

  it("reads a recent unpaid charge every round and an older one at most hourly", async () => {
    const fresh = await unpaidParcel(10);
    const older = await unpaidParcel(180);
    const olderUnread = await unpaidParcel(180);
    await setPayment(fresh, { checkedAt: minutesAgo(1) });
    await setPayment(older, { checkedAt: minutesAgo(10) });
    await setPayment(olderUnread, { checkedAt: minutesAgo(90) });

    const ids = await reconcileIdsSpaced();

    expect(ids).toContain(fresh);
    expect(ids).not.toContain(older);
    expect(ids).toContain(olderUnread);
  });
});
