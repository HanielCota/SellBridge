import { FEE_CHANNEL_NAMES, feeChannelOf } from "@sellbridge/shared/channel-fees";
import type { FulfillmentStatus, OrderStatus } from "@sellbridge/shared/schemas";
import { isSupplierQueueStatus } from "@sellbridge/shared/supplier-panel-orders";
import { and, asc, eq, inArray, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database, Transaction } from "../client.ts";
import { orders, orderShipments, shipmentEvents, storeConnections } from "../schema/index.ts";
import { linkFieldsFor } from "./shipment-link-fields.ts";

/** What a marketplace that only reports the order (Shopee, TikTok Shop) says once it left. */
export type DispatchedOrderStatus = Extract<OrderStatus, "shipped" | "delivered">;

export function dispatchedOrderStatus(status: OrderStatus): DispatchedOrderStatus | null {
  return status === "shipped" || status === "delivered" ? status : null;
}

function isBehind(parcel: FulfillmentStatus, order: DispatchedOrderStatus): boolean {
  if (isSupplierQueueStatus(parcel)) {
    return true;
  }
  return order === "delivered" && (parcel === "shipped" || parcel === "not_delivered");
}

/** The history credits the step to the channel by its name ("Shopee"), as the screens show it. */
async function channelNameOf(transaction: Transaction, storeConnectionId: string): Promise<string> {
  const [store] = await transaction
    .select({ marketplace: storeConnections.marketplace })
    .from(storeConnections)
    .where(eq(storeConnections.id, storeConnectionId));
  if (store === undefined) {
    throw new Error(`Store connection ${storeConnectionId} not found`);
  }
  return FEE_CHANNEL_NAMES[feeChannelOf(store.marketplace)];
}

/**
 * Moves the order's single parcel up to what the marketplace says about the order, never back.
 * An order split between suppliers is left out: the marketplace has one status for all of them,
 * so each parcel is marked by hand. The caller holds the order's lock.
 */
export async function moveParcelWithOrder(
  transaction: Transaction,
  order: { id: string; tenantId: string; storeConnectionId: string },
  reported: DispatchedOrderStatus,
): Promise<boolean> {
  const parcels = await transaction
    .select({ id: orderShipments.id, status: orderShipments.status })
    .from(orderShipments)
    .where(and(eq(orderShipments.orderId, order.id), eq(orderShipments.tenantId, order.tenantId)))
    .for("update");
  const parcel = parcels[0];
  if (parcel === undefined || parcels.length > 1 || !isBehind(parcel.status, reported)) {
    return false;
  }
  await transaction
    .update(orderShipments)
    .set({ status: reported, updatedAt: new Date(), ...linkFieldsFor(reported) })
    .where(eq(orderShipments.id, parcel.id));
  await transaction.insert(shipmentEvents).values({
    shipmentId: parcel.id,
    status: reported,
    actor: await channelNameOf(transaction, order.storeConnectionId),
    note: "",
  });
  return true;
}

/** Orders one round of `moveParcelsLeftBehind` brings up to date. */
export const PARCELS_LEFT_BEHIND_BATCH_LIMIT = 200;
const otherShipments = alias(orderShipments, "other_shipments");

/**
 * Brings up to date the parcels whose order already left or arrived while the parcel stayed
 * behind: the periodic order check skips an order whose own status is right, so nothing else
 * would ever move them. Returns how many moved.
 */
export async function moveParcelsLeftBehind(database: Database): Promise<number> {
  const behind = await database
    .select({ id: orders.id })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .where(
      and(
        or(
          and(
            inArray(orders.status, ["shipped", "delivered"]),
            inArray(orderShipments.status, ["forwarded", "accepted", "picking", "ready"]),
          ),
          and(
            eq(orders.status, "delivered"),
            inArray(orderShipments.status, ["shipped", "not_delivered"]),
          ),
        ),
        notExists(
          database
            .select({ id: otherShipments.id })
            .from(otherShipments)
            .where(
              and(
                eq(otherShipments.orderId, orderShipments.orderId),
                sql`${otherShipments.id} <> ${orderShipments.id}`,
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(orderShipments.createdAt))
    .limit(PARCELS_LEFT_BEHIND_BATCH_LIMIT);
  let moved = 0;
  for (const { id } of behind) {
    moved += (await moveParcelLeftBehind(database, id)) ? 1 : 0;
  }
  return moved;
}

async function moveParcelLeftBehind(database: Database, orderId: string): Promise<boolean> {
  return database.transaction(async (transaction) => {
    const [order] = await transaction
      .select({
        id: orders.id,
        tenantId: orders.tenantId,
        storeConnectionId: orders.storeConnectionId,
        status: orders.status,
      })
      .from(orders)
      .where(eq(orders.id, orderId))
      .for("update");
    const reported = order === undefined ? null : dispatchedOrderStatus(order.status);
    if (order === undefined || reported === null) {
      return false;
    }
    return moveParcelWithOrder(transaction, order, reported);
  });
}
