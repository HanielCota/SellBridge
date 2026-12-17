import { logger } from "@sellbridge/shared/logger";
import { outOfStockCancelledContent } from "@sellbridge/shared/notification-events";
import { SHIPMENT_ACTORS } from "@sellbridge/shared/schemas";
import {
  outOfStockCancelDue,
  REFUND_GRACE_AFTER_DEADLINE_IN_HOURS,
  REFUND_MINIMUM_AFTER_PAYMENT_IN_HOURS,
} from "@sellbridge/shared/shipment-payments";
import type { ShipmentTiming } from "@sellbridge/shared/shipment-delay";
import { SUPPLIER_QUEUE_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import {
  OUT_OF_STOCK_CANCEL_NOTE,
  SUPPLIER_OUT_OF_STOCK_NOTE,
} from "@sellbridge/shared/supplier-panel-orders-tabs";
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Database, Transaction } from "../client.ts";
import {
  orders,
  orderShipments,
  shipmentEvents,
  shipmentPayments,
  storeConnections,
  suppliers,
} from "../schema/index.ts";
import { syncOrderFromShipments } from "./fulfillment-status.ts";
import { notifyWorkspace } from "./notification-producers.ts";
import { channelPlaceOf } from "./sale-cancellation.ts";
import { endOfBrazilDay, supplierTimingColumns } from "./shipment-timing.ts";
import { parcelOutOfStock } from "./supplier-auto-accept.ts";

/** One sweep round cancels at most this many parcels, so a backlog never holds the worker long. */
export const OUT_OF_STOCK_CANCEL_BATCH_LIMIT = 50;

/**
 * Whether the parcel was out of stock when this cancellation happened: the supplier's "Sem
 * estoque" mark was its latest step, an item was still short (a short item keeps its date until
 * its units are held), or SellBridge cancelled it for that reason. `cancelEvent` names a
 * `shipment_events` row of status cancelled.
 */
export function outOfStockWhenCancelled(cancelEvent: SQL): SQL<boolean> {
  return sql<boolean>`(
    ${cancelEvent}.note = ${OUT_OF_STOCK_CANCEL_NOTE}
    or coalesce((
      select prior_step.note from ${shipmentEvents} as prior_step
      where prior_step.shipment_id = ${cancelEvent}.shipment_id
        and prior_step.status <> 'cancelled'
        and prior_step.created_at <= ${cancelEvent}.created_at
      order by prior_step.created_at desc
      limit 1
    ) = ${SUPPLIER_OUT_OF_STOCK_NOTE}, false)
    or exists (
      select 1 from order_shipments short_parcel
      join order_items short_item on short_item.order_id = short_parcel.order_id
      where short_parcel.id = ${cancelEvent}.shipment_id
        and short_item.stock_state in ('short', 'released')
        and (
          short_item.short_since <= ${cancelEvent}.created_at
          or (short_item.stock_state = 'short' and short_item.short_since is null)
        )
        and short_item.id::text in (
          select parcel_item ->> 'orderItemId'
          from jsonb_array_elements(short_parcel.items) parcel_item
        )
    )
  )`;
}

interface OutOfStockCandidate {
  shipmentId: string;
  orderId: string;
  paidAt: Date;
  timing: ShipmentTiming;
}

const originalPaidAt = sql<Date>`coalesce(${shipmentPayments.paidAt}, ${shipmentPayments.updatedAt})`;
const lateSince = sql<Date | null>`case
  when ${orderShipments.dispatchDeadlineAt} is not null
  then ${endOfBrazilDay(sql`${orderShipments.dispatchDeadlineAt}`)}
  else ${supplierTimingColumns.forwardedAt} + ${supplierTimingColumns.dispatchWithinHours} * interval '1 hour'
end`;
const cancelDueAt = sql<Date>`greatest(
  ${originalPaidAt} + ${REFUND_MINIMUM_AFTER_PAYMENT_IN_HOURS} * interval '1 hour',
  ${lateSince} + ${REFUND_GRACE_AFTER_DEADLINE_IN_HOURS} * interval '1 hour'
)`;

/** A late refund can already be underway or complete when the cancellation worker runs. */
const eligiblePayment = or(
  and(eq(shipmentPayments.status, "approved"), isNull(shipmentPayments.refundRequestedAt)),
  and(
    inArray(shipmentPayments.status, ["approved", "refunded"]),
    eq(shipmentPayments.refundReason, "not_dispatched"),
  ),
);

/** Select only due parcels before limiting the batch. */
async function listOutOfStockCandidates(
  executor: Database | Transaction,
  now: Date,
  shipmentId?: string,
): Promise<OutOfStockCandidate[]> {
  const rows = await executor
    .select({
      shipmentId: orderShipments.id,
      orderId: orderShipments.orderId,
      paidAt: shipmentPayments.paidAt,
      paymentUpdatedAt: shipmentPayments.updatedAt,
      status: orderShipments.status,
      dispatchDeadlineAt: orderShipments.dispatchDeadlineAt,
      estimatedDeliveryAt: orderShipments.estimatedDeliveryAt,
      ...supplierTimingColumns,
    })
    .from(orderShipments)
    .innerJoin(shipmentPayments, eq(shipmentPayments.shipmentId, orderShipments.id))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eligiblePayment,
        inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
        parcelOutOfStock,
        sql`${cancelDueAt} <= ${now.toISOString()}::timestamptz`,
        shipmentId === undefined ? undefined : eq(orderShipments.id, shipmentId),
      ),
    )
    .orderBy(asc(cancelDueAt), asc(orderShipments.id))
    .limit(shipmentId === undefined ? OUT_OF_STOCK_CANCEL_BATCH_LIMIT : 1);
  return rows.map((row) => ({
    shipmentId: row.shipmentId,
    orderId: row.orderId,
    paidAt: row.paidAt ?? row.paymentUpdatedAt,
    timing: {
      status: row.status,
      dispatchDeadlineAt: row.dispatchDeadlineAt,
      estimatedDeliveryAt: row.estimatedDeliveryAt,
      shippedAt: null,
      forwardedAt: row.forwardedAt,
      acceptWithinHours: row.acceptWithinHours,
      dispatchWithinHours: row.dispatchWithinHours,
    },
  }));
}

async function noticeBothSides(
  transaction: Transaction,
  parcel: { id: string; tenantId: string; supplierId: string },
  order: { id: string; externalOrderId: string; storeConnectionId: string },
): Promise<void> {
  const [store] = await transaction
    .select({ marketplace: storeConnections.marketplace })
    .from(storeConnections)
    .where(eq(storeConnections.id, order.storeConnectionId));
  const notice = {
    orderId: order.id,
    externalOrderId: order.externalOrderId,
    channelPlace: store === undefined ? null : channelPlaceOf(store.marketplace),
  };
  const dedupeKey = `shipment:${parcel.id}:out_of_stock_cancelled`;
  await notifyWorkspace(transaction, {
    tenantId: parcel.tenantId,
    event: "shipment_problem",
    dedupeKey,
    content: outOfStockCancelledContent({ ...notice, recipient: "reseller" }),
  });
  const [supplier] = await transaction
    .select({ organizationId: suppliers.organizationId, catalogKind: suppliers.catalogKind })
    .from(suppliers)
    .where(eq(suppliers.id, parcel.supplierId));
  if (supplier?.organizationId == null || supplier.catalogKind !== "supplier") {
    return;
  }
  await notifyWorkspace(transaction, {
    tenantId: supplier.organizationId,
    event: "shipment_problem",
    dedupeKey,
    content: outOfStockCancelledContent({ ...notice, recipient: "supplier" }),
  });
}

/**
 * Cancels one parcel that is still in the queue and out of stock, locking its order first as
 * every shipment write does. False when it moved on meanwhile (the item arrived, it shipped).
 */
async function cancelOne(
  database: Database,
  candidate: OutOfStockCandidate,
  now: Date,
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    const [order] = await transaction
      .select()
      .from(orders)
      .where(eq(orders.id, candidate.orderId))
      .for("update");
    if (order === undefined) {
      return false;
    }
    const [current] = await listOutOfStockCandidates(transaction, now, candidate.shipmentId);
    if (current === undefined || !outOfStockCancelDue({ ...current, now })) {
      return false;
    }
    const [parcel] = await transaction
      .update(orderShipments)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(orderShipments.id, candidate.shipmentId),
          inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
          parcelOutOfStock,
        ),
      )
      .returning({
        id: orderShipments.id,
        tenantId: orderShipments.tenantId,
        supplierId: orderShipments.supplierId,
      });
    if (parcel === undefined) {
      return false;
    }
    await transaction.insert(shipmentEvents).values({
      shipmentId: parcel.id,
      status: "cancelled",
      actor: SHIPMENT_ACTORS.sellbridge,
      note: OUT_OF_STOCK_CANCEL_NOTE,
    });
    await syncOrderFromShipments(transaction, order);
    await noticeBothSides(transaction, parcel, order);
    return true;
  });
}

/**
 * Cancels the paid parcels still out of stock once their deadline passed (the late-refund
 * moment), so the money goes back to the reseller through the usual refund of cancelled parcels
 * (Guilherme, 17/12/2026). The marketplace sale stays: the reseller cancels it there. Returns the
 * ids cancelled.
 */
export async function cancelOverdueOutOfStockParcels(
  database: Database,
  now: Date,
): Promise<string[]> {
  const candidates = await listOutOfStockCandidates(database, now);
  const cancelled: string[] = [];
  for (const candidate of candidates) {
    // One at a time: each locks its own order, as a reseller's or supplier's write would.
    if (await cancelOne(database, candidate, now)) {
      cancelled.push(candidate.shipmentId);
      logger.info("out_of_stock.parcel_cancelled", { shipmentId: candidate.shipmentId });
    }
  }
  return cancelled;
}
