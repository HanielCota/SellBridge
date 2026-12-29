import { randomUUID } from "node:crypto";
import type { FulfillmentStatus, OrderStatus } from "@sellbridge/shared/schemas";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  member,
  notificationDeliveries,
  orderItems,
  orders,
  orderShipments,
  shipmentEvents,
  shipmentPayments,
  supplierPaymentAccounts,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  createTestUsers,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import {
  saveAsaasAccount,
  saveOwnAsaasAccount,
  setPaymentAccountReview,
} from "./asaas-payments.ts";
import { forwardOrder, getFulfillmentDetail, listOperationalOrders } from "./fulfillment.ts";
import {
  queueSupplierPaymentReminders,
  supplierPaymentDueEvents,
} from "./notification-supplier-payments.ts";
import { setReceivingRules } from "./receiving-rules.ts";
import { countResellerToDos } from "./reseller-to-dos.ts";
import { upsertStoreConnection } from "./stores.ts";
import { sumSupplierReceivables } from "./supplier-payments-due.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const COST_IN_CENTS = 2995;
const QUANTITY = 2;

type Account = "own" | "held" | "none";

const database = createTestDatabase();
let users: Awaited<ReturnType<typeof createTestUsers>>;
let userId = "";
const cleanups: (() => Promise<void>)[] = [];

/** A reseller with one member and one store, and a supplier that receives or not. */
async function scenario(account: Account, connectedAt = new Date(Date.now() - 90 * DAY)) {
  const tenants = await createTestTenants(database, 1);
  const tenantId = tenants.ids[0] ?? "";
  await database.insert(member).values({
    id: randomUUID(),
    organizationId: tenantId,
    userId,
    role: "owner",
    createdAt: new Date(),
  });
  const store = await upsertStoreConnection(database, testStoreInput(tenantId, randomUUID()));
  const supplier = await createTestSupplierProduct(database, {
    sku: `DUE-${randomUUID()}`,
    title: "Camiseta",
    costCents: COST_IN_CENTS,
    suggestedPriceCents: 5000,
    stock: 1000,
  });
  // The tenant takes its orders and parcels along; only then can the supplier go.
  cleanups.push(tenants.cleanup, supplier.cleanup);
  if (account !== "none") {
    await linkAccount(supplier.supplierId, account, connectedAt);
  }
  return { tenantId, storeId: store.id, ...supplier };
}

async function linkAccount(supplierId: string, account: "own" | "held", connectedAt: Date) {
  if (account === "own") {
    await saveOwnAsaasAccount(database, {
      supplierId,
      userId,
      accessTokenEnc: "enc-key",
      walletId: `wallet-${supplierId}`,
    });
  }
  if (account === "held") {
    const saved = await saveAsaasAccount(database, {
      supplierId,
      userId,
      providerAccountId: `acc-${supplierId}`,
      walletId: `wallet-${supplierId}`,
      apiKeyEnc: "enc-key",
    });
    await setPaymentAccountReview(database, { accountId: saved.id, reviewStatus: "approved" });
  }
  await database
    .update(supplierPaymentAccounts)
    .set({ connectedAt })
    .where(eq(supplierPaymentAccounts.supplierId, supplierId));
}

type Scenario = Awaited<ReturnType<typeof scenario>>;

interface ParcelState {
  status: FulfillmentStatus;
  orderStatus: OrderStatus;
  shippedAt?: Date;
  deliveredAt?: Date;
}

async function parcel(owner: Scenario, state: ParcelState) {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: owner.tenantId,
      storeConnectionId: owner.storeId,
      externalOrderId: randomUUID(),
      status: "paid",
      totalCents: 10_000,
      orderedAt: new Date(),
    })
    .returning();
  if (order === undefined) throw new Error("Test order was not created");
  await database.insert(orderItems).values({
    tenantId: owner.tenantId,
    orderId: order.id,
    supplierProductId: owner.productId,
    title: "Camiseta",
    quantity: QUANTITY,
    unitPriceCents: 5000,
    unitCostCents: COST_IN_CENTS,
  });
  await forwardOrder(database, owner.tenantId, {
    orderId: order.id,
    address: testAddress,
    notes: "",
  });
  const [shipment] = await database
    .update(orderShipments)
    .set({ status: state.status })
    .where(eq(orderShipments.orderId, order.id))
    .returning();
  if (shipment === undefined) throw new Error("Test parcel was not created");
  await database.update(orders).set({ status: state.orderStatus }).where(eq(orders.id, order.id));
  await step(shipment.id, "shipped", state.shippedAt);
  await step(shipment.id, "delivered", state.deliveredAt);
  return { orderId: order.id, shipmentId: shipment.id };
}

async function step(shipmentId: string, status: "shipped" | "delivered", createdAt?: Date) {
  if (createdAt === undefined) {
    return;
  }
  await database.insert(shipmentEvents).values({ shipmentId, status, actor: "Teste", createdAt });
}

/** Moves a parcel on and dates the step, as the tracking does. */
async function move(shipmentId: string, status: "shipped" | "delivered", at: Date) {
  await database.update(orderShipments).set({ status }).where(eq(orderShipments.id, shipmentId));
  await step(shipmentId, status, at);
}

async function pay(owner: Scenario, shipmentId: string) {
  await database.insert(shipmentPayments).values({
    shipmentId,
    supplierId: owner.supplierId,
    provider: "asaas",
    status: "approved",
    amountCents: COST_IN_CENTS * QUANTITY,
    platformFeeCents: 240,
    platformFeeBasisPoints: 400,
    paidAt: new Date(),
  });
}

/** Runs the reminders at one moment and returns how many notices the reseller has so far. */
async function remindAt(tenantId: string, now: Date): Promise<number> {
  await queueSupplierPaymentReminders(database, { now, tenantId });
  return (await notices(tenantId)).length;
}

async function notices(tenantId: string) {
  return database
    .select()
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.tenantId, tenantId))
    .orderBy(notificationDeliveries.dedupeKey);
}

async function switches(on: boolean) {
  await setReceivingRules(database, {
    requireReceivingAccount: on,
    paymentBeforePreparing: on,
    userId,
    now: new Date(),
  });
}

beforeAll(async () => {
  users = await createTestUsers(database, 1);
  userId = users.ids[0] ?? "";
});

afterEach(async () => {
  await switches(false);
});

afterAll(async () => {
  for (const cleanup of cleanups) {
    await cleanup();
  }
  await users.cleanup();
  await database.$client.end();
});

describe.each([{ switchesOn: false }, { switchesOn: true }])(
  "supplier payment due, both admin switches on: $switchesOn",
  ({ switchesOn }) => {
    it.each([
      { account: "own", status: "shipped" },
      { account: "own", status: "delivered" },
      { account: "held", status: "shipped" },
      { account: "held", status: "delivered" },
    ] as const)(
      "asks the reseller for a $status parcel never paid, on the supplier's $account account",
      async ({ account, status }) => {
        const owner = await scenario(account);
        const { orderId } = await parcel(owner, { status, orderStatus: status });
        await switches(switchesOn);

        const toDos = await countResellerToDos(database, owner.tenantId);
        const detail = await getFulfillmentDetail(database, owner.tenantId, orderId);

        expect(toDos.supplierPaymentsDue).toBe(1);
        expect(detail.shipments.map((shipment) => shipment.paymentDue)).toEqual([true]);
      },
    );
  },
);

describe("supplierPaymentDue", () => {
  it("stops asking once the supplier is paid", async () => {
    const owner = await scenario("own");
    const { shipmentId } = await parcel(owner, { status: "delivered", orderStatus: "delivered" });
    await pay(owner, shipmentId);

    const toDos = await countResellerToDos(database, owner.tenantId);

    expect(toDos.supplierPaymentsDue).toBe(0);
  });

  it.each([
    { status: "not_delivered", orderStatus: "shipped" },
    { status: "returned", orderStatus: "returned" },
    { status: "cancelled", orderStatus: "cancelled" },
    { status: "shipped", orderStatus: "cancelled" },
  ] as const)("asks nothing for a $status parcel of a $orderStatus sale", async (state) => {
    const owner = await scenario("own");
    await parcel(owner, state);

    const toDos = await countResellerToDos(database, owner.tenantId);

    expect(toDos.supplierPaymentsDue).toBe(0);
  });

  it("asks for a parcel that left although its item was marked as missing", async () => {
    const owner = await scenario("own");
    const { orderId, shipmentId } = await parcel(owner, { status: "ready", orderStatus: "paid" });
    await database
      .update(orderItems)
      .set({ stockState: "short" })
      .where(eq(orderItems.orderId, orderId));
    const whileMissing = await countResellerToDos(database, owner.tenantId);
    await move(shipmentId, "shipped", new Date());

    const afterLeaving = await countResellerToDos(database, owner.tenantId);

    expect(whileMissing.supplierPaymentsDue).toBe(0);
    expect(afterLeaving.supplierPaymentsDue).toBe(1);
  });

  it("asks nothing of a sale whose buyer asked to cancel, unless the parcel left", async () => {
    const owner = await scenario("own");
    await parcel(owner, { status: "accepted", orderStatus: "paid" });
    const left = await parcel(owner, { status: "shipped", orderStatus: "shipped" });
    const waiting = await parcel(owner, { status: "accepted", orderStatus: "paid" });
    await database.delete(orderShipments).where(eq(orderShipments.id, waiting.shipmentId));
    const listed = async (stage: "payment_due" | "unforwarded") => {
      const list = await listOperationalOrders(database, owner.tenantId, {
        query: "",
        stage,
        page: 1,
      });
      return list.items.map((order) => order.id);
    };
    const before = await countResellerToDos(database, owner.tenantId);

    await database
      .update(orders)
      .set({ cancelRequestedAt: new Date() })
      .where(eq(orders.tenantId, owner.tenantId));

    expect(before).toEqual({ ordersToForward: 1, supplierPaymentsDue: 2 });
    expect(await countResellerToDos(database, owner.tenantId)).toEqual({
      ordersToForward: 0,
      supplierPaymentsDue: 1,
    });
    expect(await listed("payment_due")).toEqual([left.orderId]);
    expect(await listed("unforwarded")).toEqual([]);
  });

  it("lists the same orders the home page counts", async () => {
    const owner = await scenario("held");
    const unpaid = await parcel(owner, { status: "delivered", orderStatus: "delivered" });
    const paid = await parcel(owner, { status: "shipped", orderStatus: "shipped" });
    await pay(owner, paid.shipmentId);

    const page = await listOperationalOrders(database, owner.tenantId, {
      query: "",
      stage: "payment_due",
      page: 1,
    });

    expect(page.items.map((order) => order.id)).toEqual([unpaid.orderId]);
  });
});

describe("sumSupplierReceivables", () => {
  it("adds what resellers still owe, with or without an account to receive", async () => {
    const owner = await scenario("none");
    await parcel(owner, { status: "delivered", orderStatus: "delivered" });
    await parcel(owner, { status: "shipped", orderStatus: "shipped" });
    const paid = await parcel(owner, { status: "shipped", orderStatus: "shipped" });
    await pay(owner, paid.shipmentId);

    const receivables = await sumSupplierReceivables(database, owner.supplierId);

    expect(receivables).toEqual({
      parcels: 2,
      amountCents: 2 * COST_IN_CENTS * QUANTITY,
      withSupplier: 0,
      shipped: 1,
      delivered: 1,
    });
  });

  it("is zero when nobody owes the supplier", async () => {
    const owner = await scenario("own");

    const receivables = await sumSupplierReceivables(database, owner.supplierId);

    expect(receivables).toMatchObject({ parcels: 0, amountCents: 0 });
  });
});

describe("queueSupplierPaymentReminders", () => {
  const start = new Date("2026-12-20T12:00:00Z");
  const after = (milliseconds: number) => new Date(start.getTime() + milliseconds);
  const longAgo = new Date(start.getTime() - 60 * DAY);

  it("reminds when the parcel leaves, when it arrives and a week later, and then stops", async () => {
    const owner = await scenario("own", longAgo);
    const { shipmentId } = await parcel(owner, {
      status: "shipped",
      orderStatus: "shipped",
      shippedAt: start,
    });

    const afterLeaving = await remindAt(owner.tenantId, after(HOUR));
    const twoDaysLater = await remindAt(owner.tenantId, after(2 * DAY));
    await move(shipmentId, "delivered", after(3 * DAY));
    const afterArriving = await remindAt(owner.tenantId, after(3 * DAY + HOUR));
    const beforeTheWeek = await remindAt(owner.tenantId, after(9 * DAY));
    const afterTheWeek = await remindAt(owner.tenantId, after(10 * DAY + HOUR));
    const monthLater = await remindAt(owner.tenantId, after(40 * DAY));

    expect([afterLeaving, twoDaysLater, afterArriving, beforeTheWeek]).toEqual([1, 1, 2, 2]);
    expect([afterTheWeek, monthLater]).toEqual([3, 3]);
  });

  it("reminds once of an old parcel whose steps all came together", async () => {
    const owner = await scenario("own", longAgo);
    await parcel(owner, {
      status: "delivered",
      orderStatus: "delivered",
      shippedAt: after(-9 * DAY),
      deliveredAt: after(-8 * DAY),
    });

    const first = await remindAt(owner.tenantId, start);
    const nextDay = await remindAt(owner.tenantId, after(DAY + HOUR));
    const monthLater = await remindAt(owner.tenantId, after(30 * DAY));

    expect([first, nextDay, monthLater]).toEqual([1, 1, 1]);
  });

  it("gathers a reseller's many parcels in one notice instead of one each", async () => {
    const owner = await scenario("held", longAgo);
    for (const hoursAgo of [1, 2, 3, 4, 5]) {
      await parcel(owner, {
        status: "shipped",
        orderStatus: "shipped",
        shippedAt: after(-hoursAgo * HOUR),
      });
    }

    await remindAt(owner.tenantId, start);
    const [notice, ...others] = await notices(owner.tenantId);

    expect(others).toEqual([]);
    expect(notice?.content).toMatchObject({ heading: "Falta pagar o fornecedor em 5 pacotes" });
  });

  it("tells a person in two organizations about each of them", async () => {
    const owners = [await scenario("own", longAgo), await scenario("own", longAgo)];
    for (const owner of owners) {
      await parcel(owner, { status: "shipped", orderStatus: "shipped", shippedAt: start });
    }

    const sent = [];
    for (const { tenantId } of owners) {
      sent.push(await remindAt(tenantId, after(HOUR)));
    }

    expect(sent).toEqual([1, 1]);
  });

  it("waits a day before the next notice, then tells of what moved meanwhile", async () => {
    const owner = await scenario("own", longAgo);
    const state = { status: "shipped", orderStatus: "shipped" } as const;
    await parcel(owner, { ...state, shippedAt: start });
    await remindAt(owner.tenantId, after(HOUR));
    await parcel(owner, { ...state, shippedAt: after(2 * HOUR) });

    const sameDay = await remindAt(owner.tenantId, after(3 * HOUR));
    const nextDay = await remindAt(owner.tenantId, after(DAY + 2 * HOUR));
    const last = (await notices(owner.tenantId)).at(-1);

    expect([sameDay, nextDay]).toEqual([1, 2]);
    expect(last?.content).toMatchObject({ heading: "Falta pagar o fornecedor" });
  });

  it("says nothing until the supplier can receive, then reminds once", async () => {
    const owner = await scenario("none");
    await parcel(owner, {
      status: "delivered",
      orderStatus: "delivered",
      shippedAt: after(-30 * DAY),
      deliveredAt: after(-20 * DAY),
    });

    const withoutAccount = await remindAt(owner.tenantId, start);
    await linkAccount(owner.supplierId, "held", after(DAY));
    const withAccount = await remindAt(owner.tenantId, after(DAY + HOUR));
    const weekLater = await remindAt(owner.tenantId, after(8 * DAY));

    expect([withoutAccount, withAccount, weekLater]).toEqual([0, 1, 1]);
  });

  it("counts from the approval when the account was opened long before it", async () => {
    const owner = await scenario("none");
    const account = await saveAsaasAccount(database, {
      supplierId: owner.supplierId,
      userId,
      providerAccountId: `acc-${owner.supplierId}`,
      walletId: `wallet-${owner.supplierId}`,
      apiKeyEnc: "enc-key",
    });
    await database
      .update(supplierPaymentAccounts)
      .set({ connectedAt: new Date(Date.now() - 20 * DAY) })
      .where(eq(supplierPaymentAccounts.id, account.id));
    await parcel(owner, {
      status: "delivered",
      orderStatus: "delivered",
      deliveredAt: new Date(Date.now() - 15 * DAY),
    });
    await setPaymentAccountReview(database, { accountId: account.id, reviewStatus: "approved" });

    expect(await remindAt(owner.tenantId, new Date(Date.now() + HOUR))).toBe(1);
  });

  it("stops reminding once the supplier is paid", async () => {
    const owner = await scenario("own", longAgo);
    const { shipmentId } = await parcel(owner, {
      status: "shipped",
      orderStatus: "shipped",
      shippedAt: start,
    });
    await pay(owner, shipmentId);

    expect(await remindAt(owner.tenantId, after(HOUR))).toBe(0);
  });
});

describe("supplierPaymentDueEvents", () => {
  it("shows one bell entry for every unpaid parcel, dated by the one that moved last", async () => {
    const owner = await scenario("own");
    const yesterday = new Date(Date.now() - DAY);
    await parcel(owner, {
      status: "shipped",
      orderStatus: "shipped",
      shippedAt: new Date(Date.now() - 3 * DAY),
    });
    const latest = await parcel(owner, {
      status: "shipped",
      orderStatus: "shipped",
      shippedAt: yesterday,
    });

    const events = await supplierPaymentDueEvents(database, owner.tenantId);

    expect(events).toMatchObject([
      { kind: "supplier_payment_due", entityId: latest.orderId, parcels: 2, at: yesterday },
    ]);
  });
});
