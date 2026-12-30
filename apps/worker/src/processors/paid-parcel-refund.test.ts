import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  findSupplierPaymentAccount,
  listHeldPayments,
  retryRefusedRefund,
  updateShipment,
} from "@sellbridge/database/repositories";
import { settleHeldPayment } from "@sellbridge/payments/asaas";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import {
  ACCOUNT_KINDS,
  type AccountKind,
  connectTestAsaasAccount,
  createFakeAsaas,
  createPaidParcel,
  PLAIN_CIPHER,
  TEST_ASAAS_SETTINGS,
} from "../testing/paid-parcels.ts";
import { createAsaasPaymentProcessor } from "./asaas-payments.ts";

const HOUR_IN_MS = 60 * 60 * 1000;
const NOW = new Date();
const environment = createWorkerTestEnvironment();
const { database } = environment;
const asaas = createFakeAsaas();

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
let store: Awaited<ReturnType<typeof createTestStore>>;
const teamUserId = randomUUID();

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  catalog = await createTestProduct(database, {
    sku: `REFUND-${randomUUID().slice(0, 8)}`,
    title: "Item",
    stock: 500,
  });
  await database
    .update(schema.suppliers)
    .set({ contactEmail: "fornecedor@example.com" })
    .where(eq(schema.suppliers.id, catalog.supplierId));
  store = await createTestStore(environment, tenants.first);
  await connectTestAsaasAccount(database, catalog.supplierId);
  await database.insert(schema.user).values({
    id: teamUserId,
    name: "Equipe",
    email: `${teamUserId}@example.com`,
    emailVerified: true,
    createdAt: NOW,
    updatedAt: NOW,
  });
});

beforeEach(() => {
  asaas.reset();
  vi.stubGlobal("fetch", asaas.fetchImplementation);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  // Each round reads every held payment: one test's parcels must not reach the next one's Asaas.
  await database
    .delete(schema.shipmentPayments)
    .where(eq(schema.shipmentPayments.supplierId, catalog.supplierId));
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.delete(schema.user).where(eq(schema.user.id, teamUserId));
  await database.$client.end();
});

async function paidParcel(kind: AccountKind, paidAt: Date = NOW) {
  return createPaidParcel(database, asaas, {
    tenantId: tenants.first,
    storeId: store.id,
    supplierId: catalog.supplierId,
    productId: catalog.productId,
    kind,
    paidAt,
    now: NOW,
  });
}

async function cancelledPaidParcel(kind: AccountKind) {
  const parcel = await paidParcel(kind);
  await updateShipment(
    database,
    {
      shipmentId: parcel.shipmentId,
      status: "cancelled",
      carrier: "",
      trackingCode: "",
      trackingUrl: "",
      note: "",
    },
    { tenantId: tenants.first },
  );
  return parcel;
}

async function paymentOf(paymentId: string) {
  const [payment] = await database
    .select()
    .from(schema.shipmentPayments)
    .where(eq(schema.shipmentPayments.id, paymentId));
  return payment;
}

/** The payment job as it runs `hours` from now. */
async function runRound(hours = 0) {
  const now = new Date(NOW.getTime() + hours * HOUR_IN_MS);
  return createAsaasPaymentProcessor({
    database,
    cipher: PLAIN_CIPHER,
    settings: TEST_ASAAS_SETTINGS,
    settleLateParcel: async () => {},
    now: () => now,
  })();
}

async function retry(paymentId: string): Promise<boolean> {
  return retryRefusedRefund(database, { paymentId, userId: teamUserId, now: NOW });
}

describe.each(ACCOUNT_KINDS)("the refund of a cancelled parcel, %s account", (kind) => {
  it("is asked once when two rounds settle it at the same moment", async () => {
    const parcel = await cancelledPaidParcel(kind);
    const held = (await listHeldPayments(database, { limit: 500 })).find(
      (row) => row.payment.id === parcel.paymentId,
    );
    const account = await findSupplierPaymentAccount(database, {
      supplierId: catalog.supplierId,
      provider: "asaas",
    });
    if (held === undefined || account === null) {
      throw new Error("Nothing to settle");
    }
    const context = { database, cipher: PLAIN_CIPHER, settings: TEST_ASAAS_SETTINGS };

    await Promise.all(
      [1, 2].map(async () => settleHeldPayment(context, { account, held, now: NOW })),
    );

    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
  });

  it("is not asked again when the answer of the first request was lost", async () => {
    const parcel = await cancelledPaidParcel(kind);
    asaas.answerRefundsWith("lost");

    await runRound();
    await runRound(2);
    await runRound(4);

    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
    expect((await paymentOf(parcel.paymentId))?.refundFailedAt).toBeNull();
  });

  it("is not asked when the team already gave the money back in Asaas", async () => {
    const parcel = await cancelledPaidParcel(kind);
    asaas.changeCharge(parcel.chargeId, {
      status: "REFUNDED",
      refunds: [{ status: "DONE", value: 10 }],
    });

    await runRound();

    expect(asaas.refundRequests).toEqual([]);
    expect((await paymentOf(parcel.paymentId))?.status).toBe("refunded");
  });

  it("goes to the team after one request when it is denied in Asaas", async () => {
    const parcel = await cancelledPaidParcel(kind);

    await runRound();
    asaas.changeCharge(parcel.chargeId, { refunds: [{ status: "CANCELLED", value: 10 }] });
    await runRound(2);
    await runRound(4);

    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
    expect((await paymentOf(parcel.paymentId))?.refundError).toBe("refund_denied");
  });

  it("goes to the team without a request when a part already went back", async () => {
    const parcel = await cancelledPaidParcel(kind);
    asaas.changeCharge(parcel.chargeId, { refunds: [{ status: "DONE", value: 6 }] });

    await runRound();

    expect(asaas.refundRequests).toEqual([]);
    expect((await paymentOf(parcel.paymentId))?.refundError).toBe("partly_refunded");
  });

  it("is asked once more when the team presses twice after a refusal", async () => {
    const parcel = await cancelledPaidParcel(kind);
    asaas.answerRefundsWith("refused");
    await runRound();
    asaas.answerRefundsWith("taken");

    const pressed = await Promise.all([retry(parcel.paymentId), retry(parcel.paymentId)]);
    await runRound(2);
    await runRound(4);

    expect(pressed.filter(Boolean)).toHaveLength(1);
    expect(asaas.refundRequests).toEqual([parcel.chargeId, parcel.chargeId]);
    expect((await paymentOf(parcel.paymentId))?.refundFailedAt).toBeNull();
  });

  it("is not asked again after a refusal the team solved by hand in Asaas", async () => {
    const parcel = await cancelledPaidParcel(kind);
    asaas.answerRefundsWith("refused");
    await runRound();
    asaas.answerRefundsWith("taken");
    asaas.changeCharge(parcel.chargeId, {
      status: "REFUNDED",
      refunds: [{ status: "DONE", value: 10 }],
    });

    await retry(parcel.paymentId);
    await runRound(2);

    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
    expect((await paymentOf(parcel.paymentId))?.status).toBe("refunded");
  });

  it("cannot be asked again when a part already went back", async () => {
    const parcel = await cancelledPaidParcel(kind);
    asaas.changeCharge(parcel.chargeId, { refunds: [{ status: "DONE", value: 6 }] });
    await runRound();

    expect(await retry(parcel.paymentId)).toBe(false);
  });
});
