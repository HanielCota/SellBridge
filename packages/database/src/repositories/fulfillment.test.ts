import { randomUUID } from "node:crypto";
import { DELIVERY_CONFIRMED_BY, type MarketplaceTrackingStatus } from "@sellbridge/shared/schemas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  orderItems,
  orders,
  orderShipments,
  shipmentEvents,
  shipmentPayments,
  user,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { upsertStoreConnection } from "./stores.ts";
import {
  applyMarketplaceShipment,
  forwardOrder,
  getFulfillmentDetail,
  getSupplierShipment,
  listOperationalOrders,
  listShipmentsToTrack,
  MAX_SHIPMENT_EVENTS,
  reforwardShipment,
  revokeSupplierLink,
  rotateSupplierLink,
  updateShipment,
} from "./fulfillment.ts";
import { clearNotifications, listNotificationEvents } from "./notifications.ts";
import { upsertMarketplaceOrder } from "./orders.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplierA: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let supplierB: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let storeId = "";
async function createOrder(
  status: "paid" | "pending" = "paid",
  secondSupplier = false,
  unmapped = false,
) {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenants.tenantA,
      storeConnectionId: storeId,
      externalOrderId: randomUUID(),
      status,
      totalCents: 10000,
      orderedAt: new Date(),
    })
    .returning();
  if (!order) throw new Error("No order");
  await database.insert(orderItems).values([
    {
      tenantId: tenants.tenantA,
      orderId: order.id,
      supplierProductId: unmapped ? null : supplierA.productId,
      title: "Camiseta",
      quantity: 2,
      unitPriceCents: 5000,
      unitCostCents: 1000,
    },
    ...(secondSupplier
      ? [
          {
            tenantId: tenants.tenantA,
            orderId: order.id,
            supplierProductId: supplierB.productId,
            title: "Calça",
            quantity: 1,
            unitPriceCents: 5000,
            unitCostCents: 1000,
          },
        ]
      : []),
  ]);
  return order;
}
const forward = (orderId: string) =>
  forwardOrder(database, tenants.tenantA, {
    orderId,
    address: testAddress,
    notes: "Sem identificação do fornecedor",
  });
async function advance(
  shipmentId: string,
  status: "accepted" | "picking" | "ready" | "shipped" | "delivered",
  token?: string,
) {
  return updateShipment(
    database,
    {
      shipmentId,
      status,
      note: "",
      carrier: "Correios",
      trackingCode: "AB123456789BR",
      trackingUrl: "https://rastreamento.correios.com.br",
    },
    token ? { token } : { tenantId: tenants.tenantA },
  );
}
beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  supplierA = await createTestSupplierProduct(database, {
    sku: "FUL-A",
    title: "Camiseta",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  supplierB = await createTestSupplierProduct(database, {
    sku: "FUL-B",
    title: "Calça",
    costCents: 1000,
    suggestedPriceCents: 5000,
  });
  storeId = (await upsertStoreConnection(database, testStoreInput(tenants.tenantA, randomUUID())))
    .id;
});
afterAll(async () => {
  await tenants.cleanup();
  await supplierA.cleanup();
  await supplierB.cleanup();
  await database.$client.end();
});
/** A Mercado Livre reading of the parcel, as `loadMarketplaceShipping` returns it. */
function remote(
  status: string,
  trackingStatus: MarketplaceTrackingStatus | null,
  buyerReturnDelivered = false,
) {
  return {
    status,
    trackingStatus,
    buyerReturnDelivered,
    carrier: "Mercado Envios",
    trackingCode: "ML-404",
  };
}

/** Cancels a parcel with a reason, as the supplier (by link token) or the reseller. */
function cancel(shipmentId: string, reason: string, token?: string) {
  return updateShipment(
    database,
    {
      shipmentId,
      status: "cancelled",
      note: reason,
      carrier: "",
      trackingCode: "",
      trackingUrl: "",
    },
    token ? { token } : { tenantId: tenants.tenantA },
  );
}

/** The parcel's supplier payment, as the payment flows leave it. */
async function insertPayment(
  shipmentId: string,
  fields: Partial<typeof shipmentPayments.$inferInsert> & {
    status: (typeof shipmentPayments.$inferInsert)["status"];
  },
) {
  await database.insert(shipmentPayments).values({
    shipmentId,
    supplierId: supplierA.supplierId,
    provider: "asaas",
    amountCents: 2000,
    platformFeeCents: 80,
    platformFeeBasisPoints: 400,
    ...fields,
  });
}

async function cancelledNotices(userId = `reader-${randomUUID()}`) {
  const { events } = await listNotificationEvents(database, {
    tenantId: tenants.tenantA,
    userId,
    reviewableSince: new Date(0),
  });
  return events.filter((event) => event.kind === "shipment_cancelled");
}

/** Moves the parcel's forward back in time, as if it had been forwarded `hours` ago. */
async function forwardedHoursAgo(shipmentId: string, hours: number) {
  await database
    .update(shipmentEvents)
    .set({ createdAt: new Date(Date.now() - hours * 3_600_000) })
    .where(and(eq(shipmentEvents.shipmentId, shipmentId), eq(shipmentEvents.status, "forwarded")));
}

describe("fulfillment", () => {
  it("asks for carrier and code when a parcel ships, not for an occurrence after it", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    for (const status of ["accepted", "picking", "ready"] as const) {
      await advance(link.shipmentId, status, link.token);
    }
    const write = (status: "shipped", note: string, carrier: string) =>
      updateShipment(
        database,
        {
          shipmentId: link.shipmentId,
          status,
          note,
          carrier,
          trackingCode: carrier ? "AB1BR" : "",
          trackingUrl: "",
        },
        { token: link.token },
      );
    // A note does not stand in for the carrier when the parcel ships.
    await expect(write("shipped", "Saiu hoje", "")).rejects.toMatchObject({ code: "VALIDATION" });
    await write("shipped", "", "Correios");
    // Once shipped, an occurrence without them is recorded and keeps the carrier.
    await write("shipped", "Comprador ausente na primeira tentativa", "");
    const [stored] = await database
      .select({ carrier: orderShipments.carrier, trackingCode: orderShipments.trackingCode })
      .from(orderShipments)
      .where(eq(orderShipments.id, link.shipmentId));
    expect(stored).toEqual({ carrier: "Correios", trackingCode: "AB1BR" });
  });

  it("keeps the link through a cancellation and stops it once the parcel is delivered", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    for (const status of ["accepted", "picking", "ready", "shipped"] as const) {
      await advance(link.shipmentId, status, link.token);
    }
    expect((await getSupplierShipment(database, link.token)).status).toBe("shipped");
    await advance(link.shipmentId, "delivered");
    await expect(getSupplierShipment(database, link.token)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // The supplier who cancels still sees its own cancellation.
    const other = await createOrder();
    const [otherLink] = await forward(other.id);
    if (!otherLink) throw new Error("No link");
    await cancel(otherLink.shipmentId, "Sem o produto no estoque", otherLink.token);
    expect((await getSupplierShipment(database, otherLink.token)).status).toBe("cancelled");
  });

  it("splits by supplier, snapshots only their items and stores only a token hash", async () => {
    const order = await createOrder("paid", true);
    const links = await forward(order.id);
    expect(links).toHaveLength(2);
    const link = links[0];
    if (!link) throw new Error("No link");
    const supplierView = await getSupplierShipment(database, link.token);
    expect(supplierView.items).toHaveLength(1);
    expect(supplierView.address).toEqual(testAddress);
    expect(supplierView).not.toHaveProperty("tenantId");
    expect(supplierView).not.toHaveProperty("supplierTokenHash");
    const [stored] = await database
      .select()
      .from(orderShipments)
      .where(eq(orderShipments.id, link.shipmentId));
    expect(stored?.supplierTokenHash).not.toBe(link.token);
    await expect(
      applyMarketplaceShipment(database, tenants.tenantA, order.id, {
        status: "shipped",
        trackingStatus: "shipped",
        buyerReturnDelivered: false,
        carrier: null,
        trackingCode: "123",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("prevents cross-tenant reads, forwarding and updates, and cross-shipment token writes", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await expect(getFulfillmentDetail(database, tenants.tenantB, order.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      forwardOrder(database, tenants.tenantB, {
        orderId: order.id,
        address: testAddress,
        notes: "",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      updateShipment(
        database,
        {
          shipmentId: link.shipmentId,
          status: "accepted",
          note: "",
          carrier: "",
          trackingCode: "",
          trackingUrl: "",
        },
        { tenantId: tenants.tenantB },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(advance(randomUUID(), "accepted", link.token)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("rejects unpaid and unmapped orders and serializes concurrent forwarding", async () => {
    const unpaid = await createOrder("pending");
    await expect(forward(unpaid.id)).rejects.toMatchObject({ code: "CONFLICT" });
    const unmapped = await createOrder("paid", false, true);
    await expect(forward(unmapped.id)).rejects.toMatchObject({ code: "CONFLICT" });
    const order = await createOrder();
    const results = await Promise.allSettled([forward(order.id), forward(order.id)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(
      (await getFulfillmentDetail(database, tenants.tenantA, order.id)).shipments,
    ).toHaveLength(1);
  });
  it("asks for the district when the order is not from Shopee", async () => {
    const order = await createOrder();

    const forwarding = forwardOrder(database, tenants.tenantA, {
      orderId: order.id,
      address: { ...testAddress, neighborhood: "" },
      notes: "",
    });

    await expect(forwarding).rejects.toMatchObject({ message: "Informe o bairro" });
  });
  it("requires ordered transitions, supports supplier updates, and completes only after all parcels", async () => {
    const order = await createOrder("paid", true);
    const links = await forward(order.id);
    const first = links[0];
    if (!first) throw new Error("No link");
    await expect(advance(first.shipmentId, "shipped", first.token)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    for (const link of links)
      for (const status of ["accepted", "picking", "ready", "shipped"] as const)
        await advance(link.shipmentId, status, link.token);
    expect((await getFulfillmentDetail(database, tenants.tenantA, order.id)).order.status).toBe(
      "shipped",
    );
    // Delivery is confirmed by the reseller (or the marketplace), never through the supplier link.
    await advance(first.shipmentId, "delivered");
    expect((await getFulfillmentDetail(database, tenants.tenantA, order.id)).order.status).toBe(
      "shipped",
    );
    const second = links[1];
    if (!second) throw new Error("No second link");
    await advance(second.shipmentId, "delivered");
    expect((await getFulfillmentDetail(database, tenants.tenantA, order.id)).order.status).toBe(
      "delivered",
    );
    await upsertMarketplaceOrder(database, tenants.tenantA, storeId, {
      externalOrderId: order.externalOrderId,
      status: "paid",
      totalCents: 10000,
      marketplaceFeeCents: 0,
      buyerName: null,
      orderedAt: order.orderedAt,
      items: [],
    });
    expect((await getFulfillmentDetail(database, tenants.tenantA, order.id)).order.status).toBe(
      "delivered",
    );
  });
  it("rotates, revokes and expires supplier access", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    const replacement = await rotateSupplierLink(database, tenants.tenantA, link.shipmentId);
    await expect(getSupplierShipment(database, link.token)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect((await getSupplierShipment(database, replacement.token)).id).toBe(link.shipmentId);
    await database
      .update(orderShipments)
      .set({ supplierTokenExpiresAt: new Date(0) })
      .where(eq(orderShipments.id, link.shipmentId));
    await expect(advance(link.shipmentId, "accepted", replacement.token)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await revokeSupplierLink(database, tenants.tenantA, link.shipmentId);
    await expect(getSupplierShipment(database, replacement.token)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("records a failed delivery and the parcel coming back, and keeps final statuses", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    const shipmentStatus = async () =>
      (await getFulfillmentDetail(database, tenants.tenantA, order.id)).shipments[0]?.status;

    // Still at the supplier: Mercado Livre's own pre-dispatch steps change nothing.
    await applyMarketplaceShipment(database, tenants.tenantA, order.id, remote("handling", null));
    expect(await shipmentStatus()).toBe("forwarded");
    await applyMarketplaceShipment(
      database,
      tenants.tenantA,
      order.id,
      remote("not_delivered", "not_delivered"),
    );
    expect(await shipmentStatus()).toBe("not_delivered");
    // By hand: an occurrence note is fine, but the parcel left, so no cancel and no new status.
    const byHand = (status: "not_delivered" | "returned" | "cancelled", note: string) =>
      updateShipment(
        database,
        {
          shipmentId: link.shipmentId,
          status,
          note,
          carrier: "",
          trackingCode: "",
          trackingUrl: "",
        },
        { tenantId: tenants.tenantA },
      );
    await byHand("not_delivered", "Comprador pediu nova tentativa");
    await expect(byHand("cancelled", "Desistiu")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(byHand("returned", "Voltou")).rejects.toMatchObject({ code: "CONFLICT" });
    await applyMarketplaceShipment(
      database,
      tenants.tenantA,
      order.id,
      remote("not_delivered", "returned"),
    );
    expect(await shipmentStatus()).toBe("returned");
    await expect(byHand("returned", "Mais uma nota")).rejects.toMatchObject({ code: "CONFLICT" });
    // Back with the seller is final: a late "shipped" reading cannot reopen it.
    await applyMarketplaceShipment(
      database,
      tenants.tenantA,
      order.id,
      remote("shipped", "shipped"),
    );
    expect(await shipmentStatus()).toBe("returned");
    const detail = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    // Forwarded, the tracking code arriving, the failure, the note, the return.
    expect(detail.shipments[0]?.events.map((event) => event.status)).toEqual([
      "forwarded",
      "forwarded",
      "not_delivered",
      "not_delivered",
      "returned",
    ]);
    // The parcel came back: the order is returned, so it no longer counts as a sale.
    expect(detail.order.status).toBe("returned");
  });

  it("keeps the marketplace's delivery estimate and dispatch deadline", async () => {
    const order = await createOrder();
    await forward(order.id);
    const estimate = new Date("2026-10-20T03:00:00.000Z");
    const deadline = new Date("2026-10-16T03:00:00.000Z");
    await applyMarketplaceShipment(database, tenants.tenantA, order.id, {
      ...remote("shipped", "shipped"),
      estimatedDeliveryAt: estimate,
      dispatchDeadlineAt: deadline,
    });
    const first = (await getFulfillmentDetail(database, tenants.tenantA, order.id)).shipments[0];
    expect(first?.estimatedDeliveryAt).toEqual(estimate);
    expect(first?.dispatchDeadlineAt).toEqual(deadline);
    expect(first?.trackedAt).toBeInstanceOf(Date);
    // A later reading without the dates (the marketplace dropped them) keeps the known ones.
    await applyMarketplaceShipment(database, tenants.tenantA, order.id, {
      ...remote("shipped", "shipped"),
      estimatedDeliveryAt: null,
      dispatchDeadlineAt: null,
    });
    const second = (await getFulfillmentDetail(database, tenants.tenantA, order.id)).shipments[0];
    expect(second?.estimatedDeliveryAt).toEqual(estimate);
    expect(second?.dispatchDeadlineAt).toEqual(deadline);
  });

  it("lists only open parcels of connected Mercado Livre stores for tracking", async () => {
    const mercadoLivre = await upsertStoreConnection(database, {
      ...testStoreInput(tenants.tenantA, `ML-${randomUUID()}`),
      marketplace: "mercado_livre",
    });
    const onStore = async (externalOrderId: string, store: string, split = false) => {
      const [created] = await database
        .insert(orders)
        .values({
          tenantId: tenants.tenantA,
          storeConnectionId: store,
          externalOrderId,
          status: "paid",
          totalCents: 1000,
          orderedAt: new Date(),
        })
        .returning();
      if (!created) throw new Error("No order");
      await database.insert(orderItems).values({
        tenantId: tenants.tenantA,
        orderId: created.id,
        supplierProductId: supplierA.productId,
        title: "Item",
        quantity: 1,
        unitPriceCents: 1000,
        unitCostCents: 500,
      });
      if (split)
        await database.insert(orderItems).values({
          tenantId: tenants.tenantA,
          orderId: created.id,
          supplierProductId: supplierB.productId,
          title: "Outro item",
          quantity: 1,
          unitPriceCents: 1000,
          unitCostCents: 500,
        });
      await forward(created.id);
      return created;
    };
    const open = await onStore(`TRK-OPEN-${randomUUID()}`, mercadoLivre.id);
    const delivered = await onStore(`TRK-DONE-${randomUUID()}`, mercadoLivre.id);
    await applyMarketplaceShipment(
      database,
      tenants.tenantA,
      delivered.id,
      remote("delivered", "delivered"),
    );
    const mockStore = await createOrder();
    await forward(mockStore.id);
    // Split between two suppliers: one marketplace parcel, tracked by hand per supplier.
    const split = await onStore(`TRK-SPLIT-${randomUUID()}`, mercadoLivre.id, true);

    const tracked = (await listShipmentsToTrack(database, { limit: 500 })).map(
      (row) => row.orderId,
    );
    expect(tracked).toContain(open.id);
    expect(tracked).not.toContain(delivered.id);
    expect(tracked).not.toContain(mockStore.id);
    expect(tracked).not.toContain(split.id);
    const [row] = (await listShipmentsToTrack(database, { limit: 500 })).filter(
      (candidate) => candidate.orderId === open.id,
    );
    expect(row).toMatchObject({
      tenantId: tenants.tenantA,
      storeConnectionId: mercadoLivre.id,
      externalOrderId: open.externalOrderId,
    });
  });

  it("stops showing the buyer's address on a supplier link once the parcel is over", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    expect((await getSupplierShipment(database, link.token)).address).toEqual(testAddress);
    await cancel(link.shipmentId, "Sem estoque", link.token);
    const view = await getSupplierShipment(database, link.token);
    expect(view.status).toBe("cancelled");
    expect(view.address).toBeNull();
  });

  it("caps the occurrences of one parcel, and still lets it move on", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    const history = async () =>
      (
        await database
          .select()
          .from(shipmentEvents)
          .where(eq(shipmentEvents.shipmentId, link.shipmentId))
      ).length;
    const filler = MAX_SHIPMENT_EVENTS - 1 - (await history());
    await database.insert(shipmentEvents).values(
      Array.from({ length: filler }, () => ({
        shipmentId: link.shipmentId,
        status: "forwarded" as const,
        actor: "Fornecedor",
        note: "Ocorrência",
      })),
    );
    const note = () =>
      updateShipment(
        database,
        {
          shipmentId: link.shipmentId,
          status: "forwarded",
          note: "Mais uma ocorrência",
          carrier: "",
          trackingCode: "",
          trackingUrl: "",
        },
        { token: link.token },
      );
    await note();
    expect(await history()).toBe(MAX_SHIPMENT_EVENTS);
    await expect(note()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await history()).toBe(MAX_SHIPMENT_EVENTS);
    await advance(link.shipmentId, "accepted", link.token);
    expect(await history()).toBe(MAX_SHIPMENT_EVENTS + 1);
  });

  it("keeps a failed delivery out of shipped and delivered until the parcel comes back", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await applyMarketplaceShipment(
      database,
      tenants.tenantA,
      order.id,
      remote("not_delivered", "not_delivered"),
    );
    expect((await getFulfillmentDetail(database, tenants.tenantA, order.id)).order.status).toBe(
      "paid",
    );
  });

  it("returns a delivered order once the buyer's return parcel reaches the seller", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await applyMarketplaceShipment(
      database,
      tenants.tenantA,
      order.id,
      remote("delivered", "delivered"),
    );
    expect((await getFulfillmentDetail(database, tenants.tenantA, order.id)).order.status).toBe(
      "delivered",
    );
    await applyMarketplaceShipment(
      database,
      tenants.tenantA,
      order.id,
      remote("delivered", "delivered", true),
    );
    await applyMarketplaceShipment(
      database,
      tenants.tenantA,
      order.id,
      remote("delivered", "delivered", true),
    );
    const detail = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(detail.order.status).toBe("returned");
    // The sale parcel itself was delivered; only the order changed.
    expect(detail.shipments[0]?.status).toBe("delivered");
  });

  it("never lets the supplier link declare a delivery; the reseller and the marketplace can", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    for (const status of ["accepted", "picking", "ready", "shipped"] as const)
      await advance(link.shipmentId, status, link.token);
    await expect(advance(link.shipmentId, "delivered", link.token)).rejects.toMatchObject({
      code: "CONFLICT",
      message: DELIVERY_CONFIRMED_BY,
    });
    const [stored] = await database.select().from(orders).where(eq(orders.id, order.id));
    expect(stored).toMatchObject({ status: "shipped", deliveredAt: null });
    // Still free to log an occurrence on the way.
    await updateShipment(
      database,
      {
        shipmentId: link.shipmentId,
        status: "shipped",
        note: "Transportadora reagendou a entrega",
        carrier: "Correios",
        trackingCode: "AB123456789BR",
        trackingUrl: "",
      },
      { token: link.token },
    );

    await advance(link.shipmentId, "delivered");
    const detail = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(detail.order.status).toBe("delivered");
    expect(detail.shipments[0]?.events.at(-1)).toMatchObject({
      status: "delivered",
      actor: "Revendedor",
    });

    // The marketplace's own reading also counts, with its name on the step.
    const other = await createOrder();
    const [otherLink] = await forward(other.id);
    if (!otherLink) throw new Error("No link");
    await applyMarketplaceShipment(
      database,
      tenants.tenantA,
      other.id,
      remote("delivered", "delivered"),
    );
    const otherDetail = await getFulfillmentDetail(database, tenants.tenantA, other.id);
    expect(otherDetail.order.status).toBe("delivered");
    expect(otherDetail.shipments[0]?.events.at(-1)?.actor).toBe("Mercado Livre");
  });

  it("does not let a cancelled parcel hold the order back", async () => {
    const order = await createOrder("paid", true);
    const links = await forward(order.id);
    const [first, second] = links;
    if (!first || !second) throw new Error("No links");
    await cancel(second.shipmentId, "Sem estoque da calça", second.token);
    for (const status of ["accepted", "picking", "ready", "shipped"] as const)
      await advance(first.shipmentId, status, first.token);
    await advance(first.shipmentId, "delivered");
    expect((await getFulfillmentDetail(database, tenants.tenantA, order.id)).order.status).toBe(
      "delivered",
    );
  });

  it("re-forwards a parcel the supplier cancelled, with a new link and its history kept", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    // Not cancelled: nothing to re-forward.
    await expect(
      reforwardShipment(database, tenants.tenantA, link.shipmentId),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await cancel(link.shipmentId, "Produto em falta no depósito", link.token);
    await expect(
      reforwardShipment(database, tenants.tenantB, link.shipmentId),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const again = await reforwardShipment(database, tenants.tenantA, link.shipmentId);
    expect(again.shipmentId).toBe(link.shipmentId);
    // The old link stops working; the new one opens the same parcel, ready to start over.
    await expect(getSupplierShipment(database, link.token)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect((await getSupplierShipment(database, again.token)).status).toBe("forwarded");
    const detail = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(detail.shipments).toHaveLength(1);
    expect(detail.shipments[0]?.events.map((event) => event.status)).toEqual([
      "forwarded",
      "cancelled",
      "forwarded",
    ]);
    // The supplier can take it from the start again.
    await advance(link.shipmentId, "accepted", again.token);
  });

  it("does not re-forward a parcel of an order that is no longer paid", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await cancel(link.shipmentId, "Desistiu", link.token);
    await database.update(orders).set({ status: "cancelled" }).where(eq(orders.id, order.id));
    await expect(
      reforwardShipment(database, tenants.tenantA, link.shipmentId),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("keeps a cancelled parcel cancelled while its Pix goes back to the reseller by hand", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await cancel(link.shipmentId, "Desisti da venda");
    // Asaas refused to refund the held Pix: the team gives it back by hand.
    const refusedAt = new Date();
    await insertPayment(link.shipmentId, {
      status: "approved",
      paymentMethod: "PIX",
      paidAt: refusedAt,
      refundReason: "cancelled",
      refundRequestedAt: refusedAt,
      refundFailedAt: refusedAt,
    });

    await expect(
      reforwardShipment(database, tenants.tenantA, link.shipmentId),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("o pagamento ao fornecedor está voltando para você"),
    });

    const [shipment] = await database
      .select({ status: orderShipments.status })
      .from(orderShipments)
      .where(eq(orderShipments.id, link.shipmentId));
    expect(shipment?.status).toBe("cancelled");
  });

  it("does not re-forward a parcel whose supplier payment already went back", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await cancel(link.shipmentId, "Desisti da venda");
    await insertPayment(link.shipmentId, { status: "refunded", paymentMethod: "CREDIT_CARD" });

    await expect(
      reforwardShipment(database, tenants.tenantA, link.shipmentId),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("re-forwards a cancelled parcel whose checkout was never paid", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await cancel(link.shipmentId, "Produto em falta no depósito", link.token);
    await insertPayment(link.shipmentId, { status: "pending" });

    const again = await reforwardShipment(database, tenants.tenantA, link.shipmentId);

    expect((await getSupplierShipment(database, again.token)).status).toBe("forwarded");
  });

  it("tells the reseller when a supplier cancels, until the parcel is re-forwarded", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    const readerId = `reader-${randomUUID()}`;
    await database
      .insert(user)
      .values({ id: readerId, name: "Revendedor", email: `${readerId}@sellbridge.test` });

    await cancel(link.shipmentId, "Produto em falta no depósito", link.token);
    const notices = (await cancelledNotices(readerId)).filter(
      (event) => event.entityId === order.id,
    );
    expect(notices).toEqual([
      expect.objectContaining({
        kind: "shipment_cancelled",
        externalOrderId: order.externalOrderId,
        supplierName: expect.any(String),
        reason: "Produto em falta no depósito",
      }),
    ]);
    // Work to do, not news: clearing the list keeps it.
    await clearNotifications(database, { tenantId: tenants.tenantA, userId: readerId });
    expect((await cancelledNotices(readerId)).some((event) => event.entityId === order.id)).toBe(
      true,
    );

    await reforwardShipment(database, tenants.tenantA, link.shipmentId);
    expect((await cancelledNotices()).some((event) => event.entityId === order.id)).toBe(false);
    await database.delete(user).where(eq(user.id, readerId));
  });

  it("says how late each parcel is on the order page and in the operations list", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000);
    await database
      .update(orderShipments)
      .set({ status: "shipped", estimatedDeliveryAt: threeDaysAgo })
      .where(eq(orderShipments.id, link.shipmentId));

    const detail = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(detail.shipments[0]?.delay).toBe("delivery_overdue");
    const listed = await listOperationalOrders(database, tenants.tenantA, {
      query: order.externalOrderId,
      stage: "all",
      page: 1,
    });
    expect(listed.items[0]?.shipments[0]?.delay).toBe("delivery_overdue");

    // On time: no delay.
    await database
      .update(orderShipments)
      .set({ estimatedDeliveryAt: new Date(Date.now() + 3 * 86_400_000) })
      .where(eq(orderShipments.id, link.shipmentId));
    const onTime = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(onTime.shipments[0]?.delay).toBeNull();
  });

  it("marks only parcels with a positive checkout amount as payable in the list", async () => {
    const order = await createOrder();
    await forward(order.id);
    const listed = () =>
      listOperationalOrders(database, tenants.tenantA, {
        query: order.externalOrderId,
        stage: "all",
        page: 1,
      });

    expect((await listed()).items[0]?.shipments[0]?.hasPayableAmount).toBe(true);
    await database
      .update(orderItems)
      .set({ unitCostCents: 0 })
      .where(eq(orderItems.orderId, order.id));
    expect((await listed()).items[0]?.shipments[0]?.hasPayableAmount).toBe(false);
  });

  it("warns about a late parcel in the bell until it moves, for its tenant only", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await database
      .update(orderShipments)
      .set({ dispatchDeadlineAt: new Date(Date.now() - 2 * 86_400_000) })
      .where(eq(orderShipments.id, link.shipmentId));
    const readerId = `reader-${randomUUID()}`;
    await database
      .insert(user)
      .values({ id: readerId, name: "Revendedor", email: `${readerId}@sellbridge.test` });
    const lateNotices = async (tenantId: string) =>
      (
        await listNotificationEvents(database, {
          tenantId,
          userId: readerId,
          reviewableSince: new Date(0),
        })
      ).events.filter((event) => event.kind === "shipment_late" && event.entityId === order.id);

    expect(await lateNotices(tenants.tenantA)).toEqual([
      expect.objectContaining({
        kind: "shipment_late",
        externalOrderId: order.externalOrderId,
        delay: "dispatch_overdue",
        supplierName: expect.any(String),
      }),
    ]);
    expect(await lateNotices(tenants.tenantB)).toEqual([]);
    // Work to do, not news: clearing the list keeps it.
    await clearNotifications(database, { tenantId: tenants.tenantA, userId: readerId });
    expect(await lateNotices(tenants.tenantA)).toHaveLength(1);
    // The parcel left: the dispatch is no longer late.
    await database
      .update(orderShipments)
      .set({ status: "shipped" })
      .where(eq(orderShipments.id, link.shipmentId));
    expect(await lateNotices(tenants.tenantA)).toEqual([]);
    await database.delete(user).where(eq(user.id, readerId));
  });

  it("flags a parcel the supplier did not accept in time, on the order page and the list", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await forwardedHoursAgo(link.shipmentId, 25);

    const detail = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(detail.shipments[0]?.delay).toBe("accept_overdue");
    const listed = await listOperationalOrders(database, tenants.tenantA, {
      query: order.externalOrderId,
      stage: "all",
      page: 1,
    });
    expect(listed.items[0]?.shipments[0]?.delay).toBe("accept_overdue");

    // Accepted: the accept time stops counting, and the dispatch time is still ahead.
    await advance(link.shipmentId, "accepted", link.token);
    const accepted = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(accepted.shipments[0]?.delay).toBeNull();
    // Past the supplier's two days with no marketplace deadline: the dispatch is late.
    await forwardedHoursAgo(link.shipmentId, 49);
    const late = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(late.shipments[0]?.delay).toBe("dispatch_overdue");
  });

  it("warns in the bell about an unaccepted parcel, dated when the accept time ran out", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await forwardedHoursAgo(link.shipmentId, 30);
    const readerId = `reader-${randomUUID()}`;
    await database
      .insert(user)
      .values({ id: readerId, name: "Revendedor", email: `${readerId}@sellbridge.test` });
    const lateNotices = async (tenantId: string) =>
      (
        await listNotificationEvents(database, {
          tenantId,
          userId: readerId,
          reviewableSince: new Date(0),
        })
      ).events.filter((event) => event.kind === "shipment_late" && event.entityId === order.id);

    const [notice] = await lateNotices(tenants.tenantA);
    expect(notice).toMatchObject({ delay: "accept_overdue" });
    // Forwarded 30 hours ago with 24 to accept: late for about 6 hours.
    const lateForHours = (Date.now() - (notice?.at.getTime() ?? 0)) / 3_600_000;
    expect(lateForHours).toBeGreaterThan(5.9);
    expect(lateForHours).toBeLessThan(6.1);
    expect(await lateNotices(tenants.tenantB)).toEqual([]);
    await advance(link.shipmentId, "accepted", link.token);
    expect(await lateNotices(tenants.tenantA)).toEqual([]);
    await database.delete(user).where(eq(user.id, readerId));
  });

  it("starts the supplier's times over when a cancelled parcel is forwarded again", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await forwardedHoursAgo(link.shipmentId, 60);
    await cancel(link.shipmentId, "Produto em falta no depósito", link.token);
    const again = await reforwardShipment(database, tenants.tenantA, link.shipmentId);

    const detail = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(detail.shipments[0]?.delay).toBeNull();
    // The supplier sees by when to accept and dispatch, counted from the new forward.
    const supplierView = await getSupplierShipment(database, again.token);
    const acceptInHours = ((supplierView.acceptBy?.getTime() ?? 0) - Date.now()) / 3_600_000;
    expect(acceptInHours).toBeGreaterThan(23.9);
    expect(acceptInHours).toBeLessThanOrEqual(24);
    expect(supplierView.dispatchBy).not.toBeNull();
  });

  it("does not notify the reseller about a parcel they cancelled themselves", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    await cancel(link.shipmentId, "Cliente pediu para cancelar");
    expect((await cancelledNotices()).some((event) => event.entityId === order.id)).toBe(false);
  });

  it("filters operations by store and by sale date, inside the tenant only", async () => {
    const otherStore = (
      await upsertStoreConnection(database, testStoreInput(tenants.tenantA, randomUUID()))
    ).id;
    const recent = await createOrder();
    const [old] = await database
      .insert(orders)
      .values({
        tenantId: tenants.tenantA,
        storeConnectionId: otherStore,
        externalOrderId: `OLD-${randomUUID()}`,
        status: "paid",
        totalCents: 5000,
        orderedAt: new Date("2026-01-10T15:00:00Z"),
      })
      .returning();
    if (!old) throw new Error("No order");
    const ids = async (
      filters: Partial<Parameters<typeof listOperationalOrders>[2]>,
      tenantId = tenants.tenantA,
    ) =>
      (
        await listOperationalOrders(database, tenantId, {
          query: "",
          stage: "all",
          page: 1,
          ...filters,
        })
      ).items.map((item) => item.id);

    expect(await ids({ store: otherStore })).toEqual([old.id]);
    const firstStore = await ids({ store: storeId });
    expect(firstStore).toContain(recent.id);
    expect(firstStore).not.toContain(old.id);
    // A day range, start inclusive and end exclusive.
    const january = await ids({
      orderedFrom: new Date("2026-01-10T03:00:00Z"),
      orderedTo: new Date("2026-01-11T03:00:00Z"),
    });
    expect(january).toEqual([old.id]);
    expect(await ids({ orderedFrom: new Date("2026-01-11T03:00:00Z") })).not.toContain(old.id);
    // Another tenant's store filters nothing in: the tenant still bounds the list.
    expect(await ids({ store: otherStore }, tenants.tenantB)).toEqual([]);
    // A page past the end (kept in the address after a forward) shows the last one instead.
    const pastTheEnd = await listOperationalOrders(database, tenants.tenantA, {
      query: "",
      stage: "all",
      page: 9999,
      store: otherStore,
    });
    expect(pastTheEnd).toMatchObject({ page: 1, totalPages: 1, total: 1 });
    expect(pastTheEnd.items.map((item) => item.id)).toEqual([old.id]);
    const nothing = await listOperationalOrders(database, tenants.tenantB, {
      query: "",
      stage: "all",
      page: 5,
    });
    expect(nothing).toMatchObject({ page: 1, totalPages: 0, items: [] });
  });

  it("records marketplace progress without duplicate history and filters the queue", async () => {
    const order = await createOrder();
    const [link] = await forward(order.id);
    if (!link) throw new Error("No link");
    const shipping = {
      status: "delivered",
      trackingStatus: "delivered" as const,
      buyerReturnDelivered: false,
      carrier: "Mercado Envios",
      trackingCode: "ML123",
    };
    await applyMarketplaceShipment(database, tenants.tenantA, order.id, shipping);
    await applyMarketplaceShipment(database, tenants.tenantA, order.id, shipping);
    const detail = await getFulfillmentDetail(database, tenants.tenantA, order.id);
    expect(detail.shipments[0]?.events).toHaveLength(2);
    expect(detail.order.status).toBe("delivered");
    const page = await listOperationalOrders(database, tenants.tenantA, {
      query: order.externalOrderId,
      stage: "delivered",
      page: 1,
    });
    expect(page.items.map((item) => item.id)).toEqual([order.id]);
    expect(
      (await listOperationalOrders(database, tenants.tenantB, { query: "", stage: "all", page: 1 }))
        .total,
    ).toBe(0);
  });
});
