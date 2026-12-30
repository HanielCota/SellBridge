import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  cancelLateParcel,
  listLateParcels,
  listNotificationEvents,
  updateShipment,
} from "@sellbridge/database/repositories";
import {
  marketplaceError,
  type MarketplaceOrder,
  ORDER_UNDER_REVIEW_CAUSE,
} from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import { LATE_CANCEL_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { and, eq } from "drizzle-orm";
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
  PARCEL_ADDRESS,
  PLAIN_CIPHER,
  saleOf,
  TEST_ASAAS_SETTINGS,
} from "../testing/paid-parcels.ts";
import { createAsaasPaymentProcessor } from "./asaas-payments.ts";
import { createLateParcelSettler, isStillWithSupplier } from "./late-parcels.ts";
import { saveMarketplaceOrder } from "./order-intake.ts";

const HOUR_IN_MS = 60 * 60 * 1000;
const NOW = new Date();
/** The test supplier ships within 48 hours: the refund is due 72 hours after the forward. */
const DUE_AFTER_HOURS = 72;

const environment = createWorkerTestEnvironment();
const { database, cipher, connectors } = environment;
const asaas = createFakeAsaas();
const fetchOrder = vi.fn<(store: unknown, resource: string) => Promise<MarketplaceOrder>>();
const settlerDependencies = {
  database,
  cipher,
  connectors: {
    ...connectors,
    mock: { ...connectors.mock, fetchOrder, orderResource: (id: string) => id },
  },
  acquireRateLimit: async () => {},
  requestStockSync: async () => {},
  requestAutoForward: async () => {},
  readMercadoLivreShipping: async () => {
    throw new Error("No Mercado Livre sale in these tests");
  },
};

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
let store: Awaited<ReturnType<typeof createTestStore>>;
/** The supplier's own panel account. */
let supplierTenant = "";
const teamUserId = randomUUID();

beforeAll(async () => {
  tenants = await createTestTenants(database, 2);
  supplierTenant = tenants.ids[1] ?? "";
  catalog = await createTestProduct(database, {
    sku: `LATE-${randomUUID().slice(0, 8)}`,
    title: "Item",
    stock: 500,
  });
  await database
    .update(schema.suppliers)
    .set({ contactEmail: "fornecedor@example.com", organizationId: supplierTenant })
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
  await database.insert(schema.member).values({
    id: randomUUID(),
    organizationId: supplierTenant,
    userId: teamUserId,
    role: "owner",
    createdAt: NOW,
  });
});

beforeEach(() => {
  asaas.reset();
  fetchOrder.mockReset();
  vi.stubGlobal("fetch", asaas.fetchImplementation);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await database
    .update(schema.storeConnections)
    .set({ manual: false })
    .where(eq(schema.storeConnections.id, store.id));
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

/** A paid parcel whose refund became due `hoursPastDue` ago; its sale still reads as paid. */
async function lateParcel(kind: AccountKind, hoursPastDue = 2) {
  const paidAt = new Date(NOW.getTime() - (DUE_AFTER_HOURS + hoursPastDue) * HOUR_IN_MS);
  const parcel = await createPaidParcel(database, asaas, {
    tenantId: tenants.first,
    storeId: store.id,
    supplierId: catalog.supplierId,
    productId: catalog.productId,
    kind,
    paidAt,
    now: NOW,
  });
  fetchOrder.mockImplementation(async (_store, id) => saleOf(id, paidAt, "paid"));
  return { ...parcel, paidAt };
}
type Parcel = Awaited<ReturnType<typeof lateParcel>>;

/** The payment job as it runs `hours` from now. */
async function runRound(hours = 0) {
  const now = new Date(NOW.getTime() + hours * HOUR_IN_MS);
  return createAsaasPaymentProcessor({
    database,
    cipher: PLAIN_CIPHER,
    settings: TEST_ASAAS_SETTINGS,
    settleLateParcel: createLateParcelSettler(settlerDependencies),
    now: () => now,
  })();
}

async function parcelNow(parcel: Parcel) {
  const [row] = await database
    .select({
      status: schema.orderShipments.status,
      refundReason: schema.shipmentPayments.refundReason,
      refundRequestedAt: schema.shipmentPayments.refundRequestedAt,
    })
    .from(schema.orderShipments)
    .innerJoin(
      schema.shipmentPayments,
      eq(schema.shipmentPayments.shipmentId, schema.orderShipments.id),
    )
    .where(eq(schema.orderShipments.id, parcel.shipmentId));
  return row;
}

async function pressTeamButton(parcel: Parcel): Promise<boolean> {
  return cancelLateParcel(database, {
    paymentId: parcel.paymentId,
    orderId: parcel.orderId,
    now: NOW,
    cancellation: { by: "team", userId: teamUserId },
  });
}

async function markShipped(parcel: Parcel) {
  return updateShipment(
    database,
    {
      shipmentId: parcel.shipmentId,
      status: "shipped",
      carrier: "Correios",
      trackingCode: "AA123456789BR",
      trackingUrl: "",
      note: "",
    },
    { tenantId: tenants.first },
  );
}

async function askToCancel(parcel: Parcel, requestedAt: Date) {
  await database
    .update(schema.orders)
    .set({ cancelRequestedAt: requestedAt })
    .where(eq(schema.orders.id, parcel.orderId));
}

async function cancelRequestOf(parcel: Parcel): Promise<Date | null> {
  const [order] = await database
    .select({ requestedAt: schema.orders.cancelRequestedAt })
    .from(schema.orders)
    .where(eq(schema.orders.id, parcel.orderId));
  return order?.requestedAt ?? null;
}

/** Shopee's answer to the request to cancel, as its notification brings it. */
async function shopeeDecides(parcel: Parcel, status: "paid" | "cancelled") {
  await saveMarketplaceOrder(
    settlerDependencies,
    store,
    saleOf(parcel.externalOrderId, parcel.paidAt, status),
    { storeConnectionId: store.id },
  );
}

function spyProblems() {
  return vi.spyOn(logger, "error").mockImplementation(() => {});
}

describe.each(ACCOUNT_KINDS)("a paid parcel not shipped in time, %s account", (kind) => {
  it("is cancelled and refunded once, 24 hours after its deadline", async () => {
    const parcel = await lateParcel(kind);

    await runRound();
    await runRound(2);

    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
    expect(await parcelNow(parcel)).toMatchObject({
      status: "cancelled",
      refundReason: "not_dispatched",
      refundRequestedAt: expect.any(Date),
    });
    const [event] = await database
      .select({ actor: schema.shipmentEvents.actor, note: schema.shipmentEvents.note })
      .from(schema.shipmentEvents)
      .where(
        and(
          eq(schema.shipmentEvents.shipmentId, parcel.shipmentId),
          eq(schema.shipmentEvents.status, "cancelled"),
        ),
      );
    expect(event).toEqual({ actor: "SellBridge", note: LATE_CANCEL_NOTE });
  });

  it("tells the supplier not to ship it, on the bell and by push", async () => {
    const parcel = await lateParcel(kind);

    await runRound();

    const { events } = await listNotificationEvents(database, {
      tenantId: supplierTenant,
      userId: teamUserId,
      reviewableSince: NOW,
    });
    expect(events).toContainEqual(
      expect.objectContaining({ kind: "parcel_late_cancelled", entityId: parcel.shipmentId }),
    );
    const pushes = await database
      .select({ content: schema.notificationDeliveries.content })
      .from(schema.notificationDeliveries)
      .where(
        and(
          eq(schema.notificationDeliveries.tenantId, supplierTenant),
          eq(
            schema.notificationDeliveries.dedupeKey,
            `shipment:${parcel.shipmentId}:late_cancelled`,
          ),
        ),
      );
    expect(pushes).toHaveLength(1);
  });

  it("stays with the supplier until 24 hours after the deadline", async () => {
    const parcel = await lateParcel(kind, -1);

    await runRound();

    expect(asaas.refundRequests).toEqual([]);
    expect((await parcelNow(parcel))?.status).toBe("forwarded");
    expect(fetchOrder).not.toHaveBeenCalled();
  });

  it("is not refunded when the marketplace says the sale already left", async () => {
    const parcel = await lateParcel(kind);
    fetchOrder.mockImplementation(async (_store, id) => saleOf(id, parcel.paidAt, "shipped"));

    await runRound();

    expect(asaas.refundRequests).toEqual([]);
    expect((await parcelNow(parcel))?.status).toBe("shipped");
  });

  it("is refunded once when SellBridge and the team act at the same moment", async () => {
    const parcel = await lateParcel(kind);

    await Promise.all([runRound(), pressTeamButton(parcel)]);
    await runRound(2);
    await runRound(4);

    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
  });

  it("is refunded once when the team presses the button twice", async () => {
    const parcel = await lateParcel(kind);

    const pressed = await Promise.all([pressTeamButton(parcel), pressTeamButton(parcel)]);
    await runRound();
    await runRound(2);

    expect(pressed.filter(Boolean)).toHaveLength(1);
    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
  });

  it("is either shipped or refunded when the supplier ships at the same moment", async () => {
    const parcel = await lateParcel(kind);

    const [shipped] = await Promise.allSettled([markShipped(parcel), runRound()]);

    const now = await parcelNow(parcel);
    const wasShipped = shipped.status === "fulfilled";
    expect(now?.status).toBe(wasShipped ? "shipped" : "cancelled");
    expect(asaas.refundRequests).toHaveLength(wasShipped ? 0 : 1);
  });
});

describe.each(ACCOUNT_KINDS)("a late parcel whose buyer asked to cancel, %s account", (kind) => {
  const REQUESTED_HOURS_AGO = 10;
  const requestedAt = new Date(NOW.getTime() - REQUESTED_HOURS_AGO * HOUR_IN_MS);

  it("is refunded neither by SellBridge nor by the button while Shopee decides", async () => {
    const parcel = await lateParcel(kind);
    await askToCancel(parcel, requestedAt);
    const problems = spyProblems();

    const pressed = await pressTeamButton(parcel);
    await runRound();
    await runRound(24);

    expect(pressed).toBe(false);
    expect(asaas.refundRequests).toEqual([]);
    expect(problems).not.toHaveBeenCalled();
    expect((await parcelNow(parcel))?.status).toBe("forwarded");
  });

  it("is refunded once, only after the time it was held, when Shopee keeps the sale", async () => {
    // Two hours late before the request is answered, plus ten held: due again in eight.
    const parcel = await lateParcel(kind, 2);
    await askToCancel(parcel, requestedAt);

    await shopeeDecides(parcel, "paid");
    const pressedEarly = await pressTeamButton(parcel);
    await runRound();
    await runRound(REQUESTED_HOURS_AGO - 3);
    const beforeNewDeadline = [...asaas.refundRequests];
    await runRound(REQUESTED_HOURS_AGO - 1);
    await runRound(REQUESTED_HOURS_AGO + 1);

    expect(pressedEarly).toBe(false);
    expect(beforeNewDeadline).toEqual([]);
    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
  });

  it("is refunded once when Shopee cancels the sale", async () => {
    const parcel = await lateParcel(kind);
    await askToCancel(parcel, requestedAt);

    await shopeeDecides(parcel, "cancelled");
    const pressed = await pressTeamButton(parcel);
    await runRound();
    await runRound(2);

    expect(pressed).toBe(false);
    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
  });
});

describe("a request to cancel found while the late sale is read again", () => {
  it("is recorded and holds the money when its notice was lost", async () => {
    const parcel = await lateParcel("own");
    const problems = spyProblems();
    fetchOrder.mockRejectedValue(
      marketplaceError("Cancelamento em análise", {
        retryable: false,
        causes: [ORDER_UNDER_REVIEW_CAUSE],
      }),
    );

    await runRound();
    await runRound(24);

    expect(await cancelRequestOf(parcel)).toBeInstanceOf(Date);
    expect(fetchOrder).toHaveBeenCalledOnce();
    expect(asaas.refundRequests).toEqual([]);
    expect(problems).not.toHaveBeenCalled();
  });

  it("stays open when it arrives while an older answer is on its way", async () => {
    const parcel = await lateParcel("own");
    const arrivedAt = new Date(Date.now() + HOUR_IN_MS);
    fetchOrder.mockImplementation(async (_store, id) => {
      await askToCancel(parcel, arrivedAt);
      return saleOf(id, parcel.paidAt, "paid");
    });

    await runRound();

    expect(await cancelRequestOf(parcel)).toEqual(arrivedAt);
    expect(asaas.refundRequests).toEqual([]);
    expect((await parcelNow(parcel))?.status).toBe("forwarded");
  });
});

/** What one round did with a late parcel, and why it told the team when it did. */
async function roundOutcome(parcel: Parcel) {
  const problems = spyProblems();
  await runRound();
  const told = problems.mock.calls.find(([event]) => event === "asaas.late_parcel_needs_team");
  return {
    refunds: asaas.refundRequests.length,
    status: (await parcelNow(parcel))?.status,
    cause: told?.[1]?.cause,
  };
}

function leftToTeam(cause: string) {
  return { refunds: 0, status: "forwarded", cause };
}

describe("a late parcel the team checks first", () => {
  it("is one whose sale was typed by hand, which the button then refunds", async () => {
    const parcel = await lateParcel("own");
    await database
      .update(schema.storeConnections)
      .set({ manual: true })
      .where(eq(schema.storeConnections.id, store.id));

    expect(await roundOutcome(parcel)).toEqual(leftToTeam("typed_sale"));
    expect(await pressTeamButton(parcel)).toBe(true);
    await runRound(2);

    expect(asaas.refundRequests).toEqual([parcel.chargeId]);
  });

  it("is one of an order split between suppliers", async () => {
    const parcel = await lateParcel("own");
    const other = await createTestProduct(database, {
      sku: `LATE-OTHER-${randomUUID().slice(0, 8)}`,
      title: "Outro",
      stock: 5,
    });
    await database.insert(schema.orderShipments).values({
      tenantId: tenants.first,
      orderId: parcel.orderId,
      supplierId: other.supplierId,
      address: PARCEL_ADDRESS,
      items: [],
    });

    expect(await roundOutcome(parcel)).toEqual(leftToTeam("split_order"));
    await database
      .delete(schema.orderShipments)
      .where(eq(schema.orderShipments.supplierId, other.supplierId));
    await other.cleanup();
  });

  it("is one whose refund was due more than three days ago", async () => {
    const parcel = await lateParcel("own", 3 * 24 + 1);

    expect(await roundOutcome(parcel)).toEqual(leftToTeam("too_old"));
  });

  it("is one whose sale the marketplace refuses to show", async () => {
    const parcel = await lateParcel("own");
    fetchOrder.mockRejectedValue(marketplaceError("Venda não encontrada", { retryable: false }));

    expect(await roundOutcome(parcel)).toEqual(leftToTeam("sale_unreadable"));
  });

  it("is one whose answer SellBridge does not save, a sale older than the store here", async () => {
    const parcel = await lateParcel("own");
    const beforeTheStore = new Date("2025-12-31T00:00:00.000Z");
    fetchOrder.mockImplementation(async () => saleOf(randomUUID(), beforeTheStore, "paid"));

    expect(await roundOutcome(parcel)).toEqual(leftToTeam("sale_unreadable"));
  });
});

describe("a marketplace that does not answer about a late sale", () => {
  it("is asked again for some hours before the team is", async () => {
    const problems = spyProblems();
    const parcel = await lateParcel("own");
    fetchOrder.mockRejectedValue(marketplaceError("Fora do ar", { retryable: true }));

    await runRound();
    const problemsAtFirst = problems.mock.calls.length;
    await runRound(6);

    expect(problemsAtFirst).toBe(0);
    expect(asaas.refundRequests).toEqual([]);
    expect(problems).toHaveBeenCalledWith(
      "asaas.late_parcel_needs_team",
      expect.objectContaining({ problemKey: parcel.paymentId, cause: "sale_unreadable" }),
    );
  });
});

describe("a sale that leaves after its late parcel was cancelled", () => {
  it("is reported to the team when the money already went back", async () => {
    const parcel = await lateParcel("own");
    await runRound();
    const problems = spyProblems();

    await saveMarketplaceOrder(
      settlerDependencies,
      store,
      saleOf(parcel.externalOrderId, parcel.paidAt, "shipped"),
      { storeConnectionId: store.id },
    );

    expect(problems).toHaveBeenCalledWith(
      "asaas.late_parcel_shipped_after_refund",
      expect.objectContaining({ problemKey: parcel.paymentId }),
    );
  });

  it("holds the money for the team when the refund was not asked yet", async () => {
    const parcel = await lateParcel("own");
    await cancelLateParcel(database, {
      paymentId: parcel.paymentId,
      orderId: parcel.orderId,
      now: NOW,
      cancellation: { by: "sellbridge" },
    });
    await saveMarketplaceOrder(
      settlerDependencies,
      store,
      saleOf(parcel.externalOrderId, parcel.paidAt, "shipped"),
      { storeConnectionId: store.id },
    );
    const problems = spyProblems();

    await runRound();

    expect(asaas.refundRequests).toEqual([]);
    expect(problems).toHaveBeenCalledWith(
      "asaas.held_payment_needs_decision",
      expect.objectContaining({ problemKey: parcel.paymentId }),
    );
  });
});

describe("listLateParcels", () => {
  it("leaves out a parcel the supplier has no stock for, which has its own rule", async () => {
    const parcel = await lateParcel("own");
    await database
      .update(schema.orderItems)
      .set({ stockState: "short" })
      .where(eq(schema.orderItems.orderId, parcel.orderId));

    expect(await listLateParcels(database, { now: NOW, paymentId: parcel.paymentId })).toEqual([]);
  });
});

describe("isStillWithSupplier", () => {
  it.each([
    ["pending", null, true],
    ["handling", "waiting_for_label", true],
    ["ready_to_ship", null, true],
    ["ready_to_ship", "printed", true],
    ["ready_to_ship", "dropped_off", false],
    ["ready_to_ship", "picked_up", false],
    ["ready_to_ship", "a_step_created_later", false],
    ["shipped", null, false],
    ["not_delivered", null, false],
  ])("reads %s with %s as %s", (status, substatus, expected) => {
    expect(isStillWithSupplier({ status, substatus })).toBe(expected);
  });
});
