import { lateCancelledContent } from "@sellbridge/shared/notification-events";
import { type OrderStatus, SHIPMENT_ACTORS } from "@sellbridge/shared/schemas";
import {
  REFUND_MINIMUM_AFTER_PAYMENT_IN_HOURS,
  supplierPaymentRefundDueAt,
} from "@sellbridge/shared/shipment-payments";
import { SUPPLIER_QUEUE_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { LATE_CANCEL_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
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
import {
  effectiveDispatchDeadlineAt,
  orderCancelRequested,
  supplierTimingColumns,
} from "./shipment-timing.ts";
import { parcelOutOfStock } from "./supplier-auto-accept.ts";

const HOUR_IN_MS = 60 * 60 * 1000;

/**
 * A parcel paid through Asaas that its supplier did not ship 24 hours after the deadline, with
 * what decides whether SellBridge cancels it by itself or the team looks first.
 */
export interface LateParcel {
  paymentId: string;
  shipmentId: string;
  orderId: string;
  tenantId: string;
  supplierId: string;
  storeConnectionId: string;
  externalOrderId: string;
  orderStatus: OrderStatus;
  /** What the reseller paid for the parcel, the fee on top included. */
  paidCents: number;
  /** The reseller typed the sale: no marketplace can say whether it left. */
  isTypedSale: boolean;
  /** The order went to more than one supplier: nobody can say whose parcel left. */
  isSplitOrder: boolean;
  /** When the refund became due (`supplierPaymentRefundDueAt`). */
  dueAt: Date;
}

interface LateParcelQuery {
  now: Date;
  paymentId?: string;
}

const orderIsSplit = sql<boolean>`exists (
  select 1 from order_shipments other_parcel
  where other_parcel.order_id = ${orderShipments.orderId} and other_parcel.id <> ${orderShipments.id}
)`.mapWith(Boolean);

const LATE_PARCEL_COLUMNS = {
  paymentId: shipmentPayments.id,
  paidAt: shipmentPayments.paidAt,
  amountCents: shipmentPayments.amountCents,
  payerFeeCents: shipmentPayments.payerFeeCents,
  shipmentId: orderShipments.id,
  orderId: orderShipments.orderId,
  tenantId: orderShipments.tenantId,
  supplierId: orderShipments.supplierId,
  storeConnectionId: orders.storeConnectionId,
  externalOrderId: orders.externalOrderId,
  orderStatus: orders.status,
  cancelRequestedAt: orders.cancelRequestedAt,
  isTypedSale: storeConnections.manual,
  isSplitOrder: orderIsSplit,
  timing: {
    status: orderShipments.status,
    dispatchDeadlineAt: orderShipments.dispatchDeadlineAt,
    shownDeadlineAt: effectiveDispatchDeadlineAt,
    cancelRequested: orderCancelRequested,
    estimatedDeliveryAt: orderShipments.estimatedDeliveryAt,
    ...supplierTimingColumns,
  },
};

async function readLateParcels(
  executor: Database | Transaction,
  input: LateParcelQuery,
  cancelRequest: SQL,
): Promise<(LateParcel & { cancelRequestedAt: Date | null })[]> {
  const paidBefore = new Date(
    input.now.getTime() - REFUND_MINIMUM_AFTER_PAYMENT_IN_HOURS * HOUR_IN_MS,
  );
  const only: SQL | undefined =
    input.paymentId === undefined ? undefined : eq(shipmentPayments.id, input.paymentId);
  const rows = await executor
    .select(LATE_PARCEL_COLUMNS)
    .from(shipmentPayments)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentPayments.shipmentId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(shipmentPayments.provider, "asaas"),
        eq(shipmentPayments.status, "approved"),
        lt(shipmentPayments.paidAt, paidBefore),
        isNull(shipmentPayments.teamDecision),
        isNull(shipmentPayments.refundRequestedAt),
        isNull(shipmentPayments.releasedAt),
        inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
        sql`not ${parcelOutOfStock}`,
        cancelRequest,
        only,
      ),
    )
    .orderBy(desc(shipmentPayments.paidAt));
  return rows.flatMap(({ paidAt, amountCents, payerFeeCents, timing, ...parcel }) => {
    if (paidAt === null) {
      return [];
    }
    const dueAt = supplierPaymentRefundDueAt({ ...timing, shippedAt: null }, paidAt);
    if (dueAt > input.now) {
      return [];
    }
    return [{ ...parcel, paidCents: amountCents + payerFeeCents, dueAt }];
  });
}

/**
 * The late parcels whose money nobody decided on yet, the most recently paid first. A parcel out
 * of stock is left to its own rule, which cancels it a day earlier (`out-of-stock-cancellation`).
 * The cutoff date only ever makes the refund later, so no parcel is cancelled before the date its
 * supplier reads (Guilherme, 28/12/2026, over the rule of 21/11/2026). One whose buyer asked to
 * cancel is left out until the marketplace decides: its supplier was told not to post it, and gets
 * that time back when the sale goes on.
 */
export async function listLateParcels(
  executor: Database | Transaction,
  input: LateParcelQuery,
): Promise<LateParcel[]> {
  const late = await readLateParcels(executor, input, isNull(orders.cancelRequestedAt));
  return late.map(({ cancelRequestedAt: _none, ...parcel }) => parcel);
}

/** Since when a parcel that would be late waits for the marketplace to decide on its cancellation. */
export async function findLateParcelInReview(
  database: Database,
  input: { now: Date; paymentId: string },
): Promise<Date | null> {
  const [held] = await readLateParcels(database, input, isNotNull(orders.cancelRequestedAt));
  return held?.cancelRequestedAt ?? null;
}

type LockedOrder = typeof orders.$inferSelect;

async function noticeBothSides(
  transaction: Transaction,
  late: LateParcel,
  order: LockedOrder,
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
  const dedupeKey = `shipment:${late.shipmentId}:late_cancelled`;
  await notifyWorkspace(transaction, {
    tenantId: late.tenantId,
    event: "shipment_problem",
    dedupeKey,
    content: lateCancelledContent({ ...notice, recipient: "reseller" }),
  });
  const [supplier] = await transaction
    .select({ organizationId: suppliers.organizationId, catalogKind: suppliers.catalogKind })
    .from(suppliers)
    .where(eq(suppliers.id, late.supplierId));
  if (supplier?.organizationId == null || supplier.catalogKind !== "supplier") {
    return;
  }
  await notifyWorkspace(transaction, {
    tenantId: supplier.organizationId,
    event: "shipment_problem",
    dedupeKey,
    content: lateCancelledContent({ ...notice, recipient: "supplier" }),
  });
}

/** Who sends the money back: SellBridge by the rule, or someone of the team by the button. */
export type LateCancellation =
  { readonly by: "sellbridge" } | { readonly by: "team"; readonly userId: string };

function decisionValues(cancellation: LateCancellation, now: Date) {
  if (cancellation.by === "sellbridge") {
    return {};
  }
  return {
    teamDecision: "refund" as const,
    teamDecisionAt: now,
    teamDecisionByUserId: cancellation.userId,
  };
}

/**
 * Cancels one late parcel so its money goes back to the reseller through the refund of cancelled
 * parcels. Locks the order first, as every shipment write does, and checks the parcel again under
 * the lock: false when it left, its deadline moved or somebody decided meanwhile. SellBridge on
 * its own also stops when the sale already left; the team, who asked, does not.
 */
export async function cancelLateParcel(
  database: Database,
  input: { paymentId: string; orderId: string; now: Date; cancellation: LateCancellation },
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    const [order] = await transaction
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .for("update");
    if (order === undefined) {
      return false;
    }
    const [late] = await listLateParcels(transaction, {
      now: input.now,
      paymentId: input.paymentId,
    });
    const saleLeft = order.status === "shipped" || order.status === "delivered";
    if (late === undefined || (saleLeft && input.cancellation.by === "sellbridge")) {
      return false;
    }
    await transaction
      .update(orderShipments)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(eq(orderShipments.id, late.shipmentId));
    await transaction.insert(shipmentEvents).values({
      shipmentId: late.shipmentId,
      status: "cancelled",
      actor: SHIPMENT_ACTORS.sellbridge,
      note: LATE_CANCEL_NOTE,
    });
    await transaction
      .update(shipmentPayments)
      .set({ refundReason: "not_dispatched", ...decisionValues(input.cancellation, input.now) })
      .where(eq(shipmentPayments.id, late.paymentId));
    await syncOrderFromShipments(transaction, order);
    await noticeBothSides(transaction, late, order);
    return true;
  });
}

/** A parcel SellBridge cancelled for lateness whose money was already asked back. */
export interface RefundedLateParcel {
  paymentId: string;
  shipmentId: string;
  supplierId: string;
  paidCents: number;
}

/**
 * The late parcels of an order cancelled with the money already going back: when the marketplace
 * then says the sale left, both the product and the money are with the buyer's side.
 */
export async function listRefundedLateParcels(
  database: Database,
  orderId: string,
): Promise<RefundedLateParcel[]> {
  const rows = await database
    .select({
      paymentId: shipmentPayments.id,
      shipmentId: orderShipments.id,
      supplierId: orderShipments.supplierId,
      amountCents: shipmentPayments.amountCents,
      payerFeeCents: shipmentPayments.payerFeeCents,
    })
    .from(shipmentPayments)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentPayments.shipmentId))
    .where(
      and(
        eq(orderShipments.orderId, orderId),
        eq(orderShipments.status, "cancelled"),
        eq(shipmentPayments.refundReason, "not_dispatched"),
        sql`${shipmentPayments.refundRequestedAt} is not null`,
        sql`exists (
          select 1 from ${shipmentEvents} as late_event
          where late_event.shipment_id = ${orderShipments.id} and late_event.note = ${LATE_CANCEL_NOTE}
        )`,
      ),
    );
  return rows.map(({ amountCents, payerFeeCents, ...parcel }) => ({
    ...parcel,
    paidCents: amountCents + payerFeeCents,
  }));
}
