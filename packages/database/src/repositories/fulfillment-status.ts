import { reversedAtOfKnownOrder } from "@sellbridge/shared/sale-date";
import { and, eq } from "drizzle-orm";
import { orders, orderShipments, suppliers } from "../schema/index.ts";
import type { DatabaseExecutor } from "../client.ts";
import { recordApiEvent } from "./api-events.ts";
import { syncMarketplaceRefund } from "./marketplace-refunds.ts";
import { recordOrderStatusChange } from "./order-status-changes.ts";
import { openReturnClaims } from "./return-claims-open.ts";
import { applyStockMoves, consumedItemIds } from "./stock-reservations.ts";

type OrderStatus = (typeof orders.$inferSelect)["status"];
/** Marketplace payment updates must not erase confirmed physical shipment progress. */
export async function reconciledOrderStatus(
  database: DatabaseExecutor,
  orderId: string,
  incoming: OrderStatus,
): Promise<OrderStatus> {
  if (incoming !== "paid") return incoming;
  // A cancelled parcel is waiting to be re-forwarded or dropped: it neither ships nor holds back.
  const parcels = await database
    .select({ status: orderShipments.status, catalogKind: suppliers.catalogKind })
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(eq(orderShipments.orderId, orderId));
  // Mixed orders require every party; a stopped own preparation must be restarted.
  const shipments = parcels.some((parcel) => parcel.catalogKind === "seller")
    ? parcels
    : parcels.filter((parcel) => parcel.status !== "cancelled");
  if (shipments.length === 0) return incoming;
  // Every parcel came back without reaching the buyer: nothing was sold.
  if (shipments.every((shipment) => shipment.status === "returned")) return "returned";
  if (shipments.every((shipment) => shipment.status === "delivered")) return "delivered";
  if (shipments.every((shipment) => ["shipped", "delivered"].includes(shipment.status)))
    return "shipped";
  return incoming;
}
/**
 * Moves the order along with its parcels: shipped, delivered, or returned when every parcel came
 * back or `buyerReturned` (the buyer's return parcel reached the seller after delivery).
 */
export async function syncOrderFromShipments(
  database: DatabaseExecutor,
  order: typeof orders.$inferSelect,
  options: { buyerReturned?: boolean } = {},
) {
  if (!["paid", "shipped", "delivered"].includes(order.status)) return;
  await consumeDispatchedItems(database, order);
  const status = options.buyerReturned
    ? "returned"
    : await reconciledOrderStatus(database, order.id, "paid");
  if (status === "paid" || status === order.status) return;
  // The marketplace already said it arrived: a parcel marked as sent later never rewinds it.
  if (order.status === "delivered" && status === "shipped") return;
  const now = new Date();
  const reversedAt = reversedAtOfKnownOrder({
    reversedAt: order.reversedAt,
    paidAt: order.paidAt,
    status,
    now,
  });
  await database
    .update(orders)
    .set({
      status,
      deliveredAt: status === "delivered" ? (order.deliveredAt ?? now) : order.deliveredAt,
      reversedAt,
      // A returned sale gives its free slot back, as the marketplace sync does.
      ...(reversedAt === null ? {} : { freeSaleSlot: null }),
    })
    .where(and(eq(orders.id, order.id), eq(orders.tenantId, order.tenantId)));
  // Read before the moves below close them: these units really left the shelf.
  const leftShelfItemIds = status === "returned" ? await consumedItemIds(database, order.id) : [];
  // Shipped by the supplier: the held units leave the shelf now, not at the next marketplace sync.
  await applyStockMoves(database, order.id, status);
  // A returned order has no revenue: money already given back now shows as a return.
  await syncMarketplaceRefund(database, {
    tenantId: order.tenantId,
    orderId: order.id,
    status,
    totalCents: order.totalCents,
  });
  await recordOrderStatusChange(database, { tenantId: order.tenantId, orderId: order.id, status });
  // The reseller paid each supplier for goods that came back: each one gets a claim to answer.
  if (status === "returned") await openReturnClaims(database, order, new Date(), leftShelfItemIds);
  await recordApiEvent(database, {
    tenantId: order.tenantId,
    type: "order.status_changed",
    data: {
      orderId: order.id,
      externalOrderId: order.externalOrderId,
      storeId: order.storeConnectionId,
      status,
      previousStatus: order.status,
      totalCents: order.totalCents,
      orderedAt: order.orderedAt.toISOString(),
    },
  });
}

async function consumeDispatchedItems(
  database: DatabaseExecutor,
  order: typeof orders.$inferSelect,
) {
  const parcels = await database
    .select({ items: orderShipments.items, status: orderShipments.status })
    .from(orderShipments)
    .where(and(eq(orderShipments.orderId, order.id), eq(orderShipments.tenantId, order.tenantId)));
  const itemIds = parcels
    .filter((parcel) => parcel.status === "shipped" || parcel.status === "delivered")
    .flatMap((parcel) => parcel.items.map((item) => item.orderItemId));
  if (itemIds.length > 0) await applyStockMoves(database, order.id, "shipped", itemIds);
}
