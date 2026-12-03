import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orderItems, orders, orderShipments } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { forwardOrder } from "./fulfillment.ts";
import {
  listFeeCheckCandidates,
  listFeeCheckGroups,
  listFeeCheckParcels,
  saveFeeChecks,
  type FeeCheckState,
} from "./platform-fee-checks.ts";
import { upsertStoreConnection } from "./stores.ts";
import {
  applyProviderPayment,
  savePaymentPreference,
  startShipmentPayment,
} from "./supplier-payments.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let groupSupplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let pageSupplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let storeId = "";

const HOUR_IN_MS = 60 * 60 * 1000;
const NOVEMBER = {
  from: new Date("2026-11-01T03:00:00Z"),
  to: new Date("2026-12-01T03:00:00Z"),
};
const FOUND_AT = new Date("2026-12-03T10:00:00Z");
async function forwardedShipment(supplierProductId: string) {
  const externalOrderId = `ML-${randomUUID().slice(0, 8)}`;
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenants.tenantA,
      storeConnectionId: storeId,
      externalOrderId,
      status: "paid",
      totalCents: 10_000,
      orderedAt: new Date(),
    })
    .returning();
  if (order === undefined) throw new Error("No order");
  await database.insert(orderItems).values({
    tenantId: tenants.tenantA,
    orderId: order.id,
    supplierProductId,
    title: "Camiseta",
    quantity: 2,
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
  return { shipmentId: shipment.id, externalOrderId };
}

/** A parcel of `owner` paid on `paidAt`, or left unpaid. */
async function parcel(owner: typeof supplier, paidAt: Date | null) {
  const { shipmentId, externalOrderId } = await forwardedShipment(owner.productId);
  const payment = await startShipmentPayment(database, {
    shipmentId,
    supplierId: owner.supplierId,
    provider: "asaas",
    amountCents: 6000,
    platformFeeCents: 240,
    platformFeeBasisPoints: 400,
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
    amountCents: 6000,
    platformFeeCents: 240,
  });
  if (paidAt !== null) {
    await applyProviderPayment(database, {
      paymentId: payment.id,
      providerPaymentId: chargeId,
      status: "approved",
      paymentMethod: "PIX",
      approvedAt: paidAt,
    });
  }
  return { shipmentId, paymentId: payment.id, externalOrderId };
}

function found(overrides: Partial<FeeCheckState> = {}): FeeCheckState {
  return {
    verdict: "received",
    asaasSplitId: `split_${randomUUID()}`,
    splitStatus: "DONE",
    splitCancellationReason: null,
    receivedFeeCents: 240,
    splitCreditDate: "2026-11-06",
    flaggedAt: null,
    ...overrides,
  };
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  supplier = await createTestSupplierProduct(database, {
    sku: `PFC-${randomUUID().slice(0, 6)}`,
    title: "Camiseta",
    costCents: 3000,
    suggestedPriceCents: 5000,
  });
  groupSupplier = await createTestSupplierProduct(database, {
    sku: `PFG-${randomUUID().slice(0, 6)}`,
    title: "Boné",
    costCents: 3000,
    suggestedPriceCents: 5000,
  });
  pageSupplier = await createTestSupplierProduct(database, {
    sku: `PFP-${randomUUID().slice(0, 6)}`,
    title: "Meia",
    costCents: 3000,
    suggestedPriceCents: 5000,
  });
  storeId = (await upsertStoreConnection(database, testStoreInput(tenants.tenantA, randomUUID())))
    .id;
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
  await groupSupplier.cleanup();
  await pageSupplier.cleanup();
  await database.$client.end();
});

describe("platform fee checks", () => {
  it("lists paid Asaas parcels with their last check and leaves unpaid ones out", async () => {
    const paid = await parcel(supplier, new Date("2026-11-05T12:00:00Z"));
    const unpaid = await parcel(supplier, null);
    await saveFeeChecks(database, [
      { ...found({ verdict: "cash" }), shipmentPaymentId: paid.paymentId, foundAt: FOUND_AT },
    ]);

    const candidates = await listFeeCheckCandidates(database, { afterId: null, limit: 1000 });
    const ids = candidates.map((candidate) => candidate.id);

    expect(ids).toContain(paid.paymentId);
    expect(ids).not.toContain(unpaid.paymentId);
    expect(candidates.find((candidate) => candidate.id === paid.paymentId)).toMatchObject({
      supplierId: supplier.supplierId,
      status: "approved",
      platformFeeCents: 240,
      providerPaymentId: expect.stringMatching(/^pay_/),
      current: { verdict: "cash", receivedFeeCents: 240 },
    });
  });

  it("replaces a parcel's check when the job finds something new", async () => {
    const paid = await parcel(supplier, new Date("2026-11-06T12:00:00Z"));
    const flaggedAt = new Date("2026-12-03T11:00:00Z");
    await saveFeeChecks(database, [
      { ...found({ verdict: "awaiting" }), shipmentPaymentId: paid.paymentId, foundAt: FOUND_AT },
    ]);

    await saveFeeChecks(database, [
      {
        ...found({ verdict: "lower", receivedFeeCents: 100, flaggedAt }),
        shipmentPaymentId: paid.paymentId,
        foundAt: flaggedAt,
      },
    ]);
    const candidates = await listFeeCheckCandidates(database, { afterId: null, limit: 1000 });

    expect(candidates.find((candidate) => candidate.id === paid.paymentId)?.current).toMatchObject({
      verdict: "lower",
      receivedFeeCents: 100,
      flaggedAt,
    });
  });

  it("adds a supplier's month up by status and verdict, unchecked parcels apart", async () => {
    const own = groupSupplier;
    const first = await parcel(own, new Date("2026-11-10T12:00:00Z"));
    const second = await parcel(own, new Date("2026-11-11T12:00:00Z"));
    await parcel(own, new Date("2026-11-12T12:00:00Z"));
    await parcel(own, new Date("2026-10-20T12:00:00Z"));
    await saveFeeChecks(database, [
      { ...found(), shipmentPaymentId: first.paymentId, foundAt: FOUND_AT },
      { ...found(), shipmentPaymentId: second.paymentId, foundAt: FOUND_AT },
    ]);

    const groups = await listFeeCheckGroups(database, NOVEMBER);
    const mine = groups.filter((group) => group.supplierId === own.supplierId);

    expect(
      mine.toSorted((left, right) => (left.verdict ?? "").localeCompare(right.verdict ?? "")),
    ).toEqual([
      {
        supplierId: own.supplierId,
        supplierName: expect.any(String),
        status: "approved",
        verdict: null,
        parcelCount: 1,
        amountCents: 6000,
        platformFeeCents: 240,
        receivedFeeCents: 0,
        credited: false,
      },
      {
        supplierId: own.supplierId,
        supplierName: expect.any(String),
        status: "approved",
        verdict: "received",
        parcelCount: 2,
        amountCents: 12_000,
        platformFeeCents: 480,
        receivedFeeCents: 480,
        credited: true,
      },
    ]);
  });

  it("lists a supplier's parcels of the period by page, and only problems when asked", async () => {
    const own = pageSupplier;
    const older = await parcel(own, new Date("2026-11-03T12:00:00Z"));
    const newer = await parcel(own, new Date("2026-11-25T12:00:00Z"));
    await saveFeeChecks(database, [
      {
        ...found({
          verdict: "cash",
          splitStatus: "CANCELLED",
          splitCancellationReason: "PAYMENT_RECEIVED_IN_CASH",
        }),
        shipmentPaymentId: older.paymentId,
        foundAt: FOUND_AT,
      },
      { ...found(), shipmentPaymentId: newer.paymentId, foundAt: FOUND_AT },
    ]);
    const base = { ...NOVEMBER, supplierId: own.supplierId, onlyProblems: false };

    const firstPage = await listFeeCheckParcels(database, { ...base, cursor: null, limit: 1 });
    const last = firstPage.at(-1);
    if (last === undefined) throw new Error("Empty first page");
    const secondPage = await listFeeCheckParcels(database, {
      ...base,
      cursor: { paidAt: last.paidAt, id: last.id },
      limit: 10,
    });
    const problems = await listFeeCheckParcels(database, {
      ...base,
      onlyProblems: true,
      cursor: null,
      limit: 10,
    });

    expect(firstPage.map((row) => row.id)).toEqual([newer.paymentId]);
    expect(secondPage.map((row) => row.id)).toEqual([older.paymentId]);
    expect(problems).toEqual([
      expect.objectContaining({
        id: older.paymentId,
        externalOrderId: older.externalOrderId,
        verdict: "cash",
        splitCancellationReason: "PAYMENT_RECEIVED_IN_CASH",
      }),
    ]);
  });
});
