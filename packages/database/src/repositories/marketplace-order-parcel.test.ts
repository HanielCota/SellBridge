import { randomUUID } from "node:crypto";
import { type EscrowAction, escrowActionFor } from "@sellbridge/shared/escrow-release";
import type { FulfillmentStatus, OrderStatus } from "@sellbridge/shared/schemas";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  orderItems,
  orders,
  orderShipments,
  shipmentEvents,
  shipmentPayments,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  createTestUsers,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { forwardOrder, updateShipment } from "./fulfillment.ts";
import { listHeldPayments, markEscrowReleased } from "./held-payments.ts";
import { moveParcelsLeftBehind } from "./marketplace-order-parcel.ts";
import { upsertMarketplaceOrder } from "./orders.ts";
import { endReturnReviews, startReturnReviews } from "./return-review.ts";
import { setReceivingRules } from "./receiving-rules.ts";
import { upsertStoreConnection } from "./stores.ts";

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const WHOLE_TABLE = 10_000;

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let first: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let second: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let tenantId = "";
let storeId = "";

async function testSupplier() {
  return createTestSupplierProduct(database, {
    sku: `FOLLOW-${randomUUID()}`,
    title: "Caneca",
    costCents: 1000,
    suggestedPriceCents: 2500,
    stock: 1000,
  });
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  users = await createTestUsers(database, 1);
  tenantId = tenants.ids[0] ?? "";
  storeId = (
    await upsertStoreConnection(database, {
      ...testStoreInput(tenantId, randomUUID()),
      marketplace: "shopee",
    })
  ).id;
  first = await testSupplier();
  second = await testSupplier();
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
  await first.cleanup();
  await second.cleanup();
  await database.$client.end();
});

type Reported = "paid" | "shipped" | "delivered" | "cancelled";

/** A paid sale already forwarded, one parcel per product, and the marketplace's next readings. */
async function forwardedSale(productIds: readonly string[]) {
  const externalOrderId = `FOLLOW-${randomUUID()}`;
  const report = async (status: Reported) =>
    upsertMarketplaceOrder(database, tenantId, storeId, {
      externalOrderId,
      status,
      totalCents: 5000,
      buyerName: null,
      orderedAt: new Date(),
      items: [],
    });
  const { orderId } = await report("paid");
  await database.insert(orderItems).values(
    productIds.map((supplierProductId) => ({
      tenantId,
      orderId,
      supplierProductId,
      title: "Caneca",
      quantity: 1,
      unitPriceCents: 2500,
      unitCostCents: 1000,
    })),
  );
  const parcels = await forwardOrder(database, tenantId, {
    orderId,
    address: testAddress,
    notes: "",
  });
  const changeAt = (daysLater: number) => ({
    storeConnectionId: storeId,
    externalOrderIds: [externalOrderId],
    now: new Date(Date.now() + daysLater * DAY_IN_MS),
  });
  const startReview = async (daysLater: number) =>
    startReturnReviews(database, changeAt(daysLater));
  const endReview = async (daysLater: number) => endReturnReviews(database, changeAt(daysLater));
  return {
    orderId,
    report,
    startReview,
    endReview,
    shipmentIds: parcels.map((parcel) => parcel.shipmentId),
  };
}

/** The one parcel of a sale with a single supplier. */
async function singleParcelSale() {
  const sale = await forwardedSale([first.productId]);
  const [shipmentId] = sale.shipmentIds;
  if (shipmentId === undefined) throw new Error("Test parcel was not created");
  return { ...sale, shipmentId };
}

async function setParcel(shipmentId: string, status: FulfillmentStatus) {
  await database.update(orderShipments).set({ status }).where(eq(orderShipments.id, shipmentId));
  await database.insert(shipmentEvents).values({ shipmentId, status, actor: "Fornecedor" });
}

async function parcelStatuses(orderId: string) {
  const rows = await database
    .select({ status: orderShipments.status })
    .from(orderShipments)
    .where(eq(orderShipments.orderId, orderId));
  return rows.map((row) => row.status);
}

async function orderStatus(orderId: string): Promise<OrderStatus | undefined> {
  const [row] = await database
    .select({ status: orders.status })
    .from(orders)
    .where(eq(orders.id, orderId));
  return row?.status;
}

async function marketplaceSteps(shipmentId: string) {
  const rows = await database
    .select({ status: shipmentEvents.status })
    .from(shipmentEvents)
    .where(and(eq(shipmentEvents.shipmentId, shipmentId), eq(shipmentEvents.actor, "Shopee")))
    .orderBy(asc(shipmentEvents.createdAt));
  return rows.map((row) => row.status);
}

/** Paid into the supplier's own Asaas account, or into the one SellBridge opened and holds. */
async function pay(
  shipmentId: string,
  account: "own" | "held",
  supplierId = first.supplierId,
): Promise<string> {
  const id = randomUUID();
  const guarantee = {
    escrowId: randomUUID(),
    escrowStatus: "active" as const,
    escrowExpiresAt: new Date(Date.now() + 30 * DAY_IN_MS),
  };
  await database.insert(shipmentPayments).values({
    id,
    shipmentId,
    supplierId,
    provider: "asaas",
    status: "approved",
    amountCents: 1000,
    platformFeeCents: 40,
    platformFeeBasisPoints: 400,
    paidAt: new Date(),
    directToSupplier: account === "own",
    ...(account === "held" ? guarantee : {}),
  });
  return id;
}

/** What the money rule decides for the parcel `daysLater` from now. */
async function moneyAction(shipmentId: string, daysLater = 0): Promise<EscrowAction["kind"]> {
  const payments = await listHeldPayments(database, { limit: WHOLE_TABLE });
  const held = payments.find((row) => row.payment.shipmentId === shipmentId);
  if (held === undefined) throw new Error("Test payment is not held");
  const { payment } = held;
  return escrowActionFor({
    shipmentStatus: held.shipmentStatus,
    deliveredAt: held.deliveredAt,
    hasOpenReturnClaim: held.hasOpenReturnClaim,
    returnCredit: null,
    cancelledMaybePosted: held.cancelledMaybePosted,
    cancelledAfterDelivery: held.cancelledAfterDelivery,
    returnReview: held.returnReview,
    hasChargeback: false,
    teamDecision: null,
    escrow: { status: "active", expiresAt: payment.escrowExpiresAt ?? new Date() },
    now: new Date(Date.now() + daysLater * DAY_IN_MS),
  }).kind;
}

describe("a parcel whose marketplace only reports the order", () => {
  it("leaves the supplier's queue when the order is shipped and settles when it is delivered", async () => {
    const sale = await singleParcelSale();

    await sale.report("shipped");
    const afterShipped = await parcelStatuses(sale.orderId);
    await sale.report("delivered");

    expect(afterShipped).toEqual(["shipped"]);
    expect(await parcelStatuses(sale.orderId)).toEqual(["delivered"]);
    expect(await marketplaceSteps(sale.shipmentId)).toEqual(["shipped", "delivered"]);
  });

  it("records each step once however many times the marketplace repeats it", async () => {
    const sale = await singleParcelSale();

    await sale.report("shipped");
    await sale.report("shipped");

    expect(await marketplaceSteps(sale.shipmentId)).toEqual(["shipped"]);
  });

  it("keeps a delivered parcel and its order when an older reading arrives late", async () => {
    const sale = await singleParcelSale();
    await sale.report("delivered");

    await sale.report("shipped");
    await sale.report("paid");

    expect(await parcelStatuses(sale.orderId)).toEqual(["delivered"]);
    expect(await orderStatus(sale.orderId)).toBe("delivered");
  });

  it("keeps a cancelled parcel cancelled", async () => {
    const sale = await singleParcelSale();
    await setParcel(sale.shipmentId, "cancelled");

    await sale.report("shipped");

    expect(await parcelStatuses(sale.orderId)).toEqual(["cancelled"]);
  });

  it("moves even with both payment rules on and the supplier not paid", async () => {
    const rules = { userId: users.ids[0] ?? "", now: new Date() };
    await setReceivingRules(database, {
      ...rules,
      requireReceivingAccount: true,
      paymentBeforePreparing: true,
    });
    try {
      const sale = await singleParcelSale();

      await sale.report("shipped");

      expect(await parcelStatuses(sale.orderId)).toEqual(["shipped"]);
    } finally {
      await setReceivingRules(database, {
        ...rules,
        requireReceivingAccount: false,
        paymentBeforePreparing: false,
      });
    }
  });
});

describe("an order split between two suppliers", () => {
  it("leaves each parcel to be marked by hand", async () => {
    const sale = await forwardedSale([first.productId, second.productId]);

    await sale.report("shipped");

    expect(await parcelStatuses(sale.orderId)).not.toContain("shipped");
    expect(await orderStatus(sale.orderId)).toBe("shipped");
  });

  it("stays delivered when its parcels are marked as sent afterwards", async () => {
    const sale = await forwardedSale([first.productId, second.productId]);
    await sale.report("delivered");

    for (const shipmentId of sale.shipmentIds) {
      await setParcel(shipmentId, "ready");
      await updateShipment(
        database,
        {
          shipmentId,
          status: "shipped",
          carrier: "Correios",
          trackingCode: "QB000000001BR",
          trackingUrl: "",
          note: "",
        },
        { tenantId },
      );
    }

    expect(await parcelStatuses(sale.orderId)).toEqual(["shipped", "shipped"]);
    expect(await orderStatus(sale.orderId)).toBe("delivered");
  });
});

describe.each(["own", "held"] as const)("the money of a paid parcel, %s account", (account) => {
  it("goes to the supplier seven days after the marketplace says it was delivered", async () => {
    const sale = await singleParcelSale();
    await pay(sale.shipmentId, account);

    await sale.report("delivered");

    expect(await moneyAction(sale.shipmentId)).toBe("wait");
    expect(await moneyAction(sale.shipmentId, 8)).toBe("release");
  });

  it("is not refunded when the sale is cancelled with the parcel on its way", async () => {
    const sale = await singleParcelSale();
    await pay(sale.shipmentId, account);
    await sale.report("shipped");

    await sale.report("cancelled");

    expect(await parcelStatuses(sale.orderId)).toEqual(["shipped"]);
    expect(await moneyAction(sale.shipmentId)).toBe("wait");
  });

  it("is not refunded when the parcel had stayed behind its order", async () => {
    const sale = await singleParcelSale();
    await pay(sale.shipmentId, account);
    await database.update(orders).set({ status: "shipped" }).where(eq(orders.id, sale.orderId));

    await sale.report("cancelled");

    expect(await parcelStatuses(sale.orderId)).toEqual(["shipped"]);
    expect(await moneyAction(sale.shipmentId)).toBe("wait");
  });

  it("waits for the team when the sale is cancelled after the delivery", async () => {
    const sale = await singleParcelSale();
    await pay(sale.shipmentId, account);
    await sale.report("delivered");

    await sale.report("cancelled");

    expect(await parcelStatuses(sale.orderId)).toEqual(["delivered"]);
    expect(await moneyAction(sale.shipmentId)).toBe("paused");
    expect(await moneyAction(sale.shipmentId, 8)).toBe("paused");
  });

  it("waits past the seventh day while the marketplace reviews a return", async () => {
    const sale = await singleParcelSale();
    await pay(sale.shipmentId, account);
    await sale.report("delivered");

    await sale.startReview(2);

    expect(await moneyAction(sale.shipmentId, 7.1)).toBe("paused");
    expect(await moneyAction(sale.shipmentId, 15)).toBe("paused");
  });

  it("gets back the days of a review that ended without undoing the sale", async () => {
    const sale = await singleParcelSale();
    await pay(sale.shipmentId, account);
    await sale.report("delivered");

    await sale.startReview(2);
    await sale.endReview(6);

    expect(await moneyAction(sale.shipmentId, 10.9)).toBe("wait");
    expect(await moneyAction(sale.shipmentId, 11.1)).toBe("release");
  });

  it("goes on counting when the marketplace reports the sale as delivered again", async () => {
    const sale = await singleParcelSale();
    await pay(sale.shipmentId, account);
    await sale.report("delivered");
    await sale.startReview(0);

    await sale.report("delivered");

    expect(await moneyAction(sale.shipmentId, 7.1)).toBe("release");
  });

  it("stops again when the buyer asks for another return", async () => {
    const sale = await singleParcelSale();
    await pay(sale.shipmentId, account);
    await sale.report("delivered");
    await sale.startReview(1);
    await sale.endReview(2);

    const reopened = await sale.startReview(3);
    const repeated = await sale.startReview(4);

    expect([reopened, repeated]).toEqual([1, 0]);
    expect(await moneyAction(sale.shipmentId, 9)).toBe("paused");
  });

  it("stays with the supplier when the sale is cancelled after the money was released", async () => {
    const sale = await singleParcelSale();
    const paymentId = await pay(sale.shipmentId, account);
    await sale.report("delivered");
    await markEscrowReleased(database, { paymentId, now: new Date() });

    await sale.report("cancelled");

    const held = await listHeldPayments(database, { limit: WHOLE_TABLE });
    expect(held.map((row) => row.payment.id)).not.toContain(paymentId);
  });

  it("goes back when the sale is cancelled before anything left", async () => {
    const sale = await singleParcelSale();
    await pay(sale.shipmentId, account);

    await sale.report("cancelled");

    expect(await parcelStatuses(sale.orderId)).toEqual(["cancelled"]);
    expect(await moneyAction(sale.shipmentId)).toBe("refund");
  });

  it("waits for the team when a split sale is cancelled after the marketplace said it left", async () => {
    const sale = await forwardedSale([first.productId, second.productId]);
    const [shipmentId = ""] = sale.shipmentIds;
    await pay(shipmentId, account);
    await sale.report("shipped");

    await sale.report("cancelled");

    const [cancelled] = await database
      .select({ note: shipmentEvents.note })
      .from(shipmentEvents)
      .where(
        and(eq(shipmentEvents.shipmentId, shipmentId), eq(shipmentEvents.status, "cancelled")),
      );
    expect(await moneyAction(shipmentId)).toBe("paused");
    expect(cancelled?.note).not.toContain("devolva ao estoque");
  });
});

describe("moveParcelsLeftBehind", () => {
  it("brings up to date parcels whose order moved on before they followed it", async () => {
    const shipped = await singleParcelSale();
    const delivered = await singleParcelSale();
    const waiting = await singleParcelSale();
    await setParcel(delivered.shipmentId, "shipped");
    await database.update(orders).set({ status: "shipped" }).where(eq(orders.id, shipped.orderId));
    await database
      .update(orders)
      .set({ status: "delivered" })
      .where(eq(orders.id, delivered.orderId));
    const waitingBefore = await parcelStatuses(waiting.orderId);

    await moveParcelsLeftBehind(database);

    expect(await parcelStatuses(shipped.orderId)).toEqual(["shipped"]);
    expect(await parcelStatuses(delivered.orderId)).toEqual(["delivered"]);
    expect(await parcelStatuses(waiting.orderId)).toEqual(waitingBefore);
  });

  it("leaves split orders alone", async () => {
    const sale = await forwardedSale([first.productId, second.productId]);
    await sale.report("shipped");

    await moveParcelsLeftBehind(database);

    expect(await parcelStatuses(sale.orderId)).not.toContain("shipped");
  });
});
