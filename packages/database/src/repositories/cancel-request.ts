import {
  cancelRequestStage,
  type CancelRequestStage,
} from "@sellbridge/shared/buyer-cancel-request";
import { supplierCancelRequestContent } from "@sellbridge/shared/notification-events";
import { SUPPLIER_QUEUE_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { and, asc, eq, inArray, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm";
import type { Database, Transaction } from "../client.ts";
import {
  orderItems,
  orders,
  orderShipments,
  storeConnections,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import { notifyWorkspace } from "./notification-producers.ts";
import type { ReturnReviewChange } from "./return-review.ts";
import { supplierPaymentDue } from "./supplier-payments-due.ts";

/** The sale is over: a request to cancel has nothing left to decide. */
const UNDONE_STATUSES = ["cancelled", "returned"] as const;

interface RequestedOrder {
  id: string;
  externalOrderId: string;
}

/** Tells the suppliers holding a parcel of the order, by the channels each one chose. */
async function notifySuppliers(
  transaction: Transaction,
  order: RequestedOrder,
  now: Date,
): Promise<void> {
  const parcels = await transaction
    .select({ id: orderShipments.id, organizationId: suppliers.organizationId })
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(orderShipments.orderId, order.id),
        inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
        eq(suppliers.catalogKind, "supplier"),
      ),
    );
  for (const parcel of parcels) {
    if (parcel.organizationId === null) {
      continue;
    }
    await notifyWorkspace(transaction, {
      tenantId: parcel.organizationId,
      event: "shipment_problem",
      dedupeKey: `shipment:${parcel.id}:cancel_requested:${now.toISOString()}`,
      content: supplierCancelRequestContent(order.externalOrderId),
    });
  }
}

/**
 * The buyers of these orders asked to cancel and the marketplace has not decided. Repeating it
 * changes nothing and tells nobody twice; an order SellBridge does not have, or already undone, is
 * left out. Returns how many requests started.
 */
export async function startCancelRequests(
  database: Database,
  change: ReturnReviewChange,
): Promise<number> {
  if (change.externalOrderIds.length === 0) {
    return 0;
  }
  return database.transaction(async (transaction) => {
    const started = await transaction
      .update(orders)
      .set({ cancelRequestedAt: change.now })
      .where(
        and(
          eq(orders.storeConnectionId, change.storeConnectionId),
          inArray(orders.externalOrderId, [...change.externalOrderIds]),
          notInArray(orders.status, [...UNDONE_STATUSES]),
          isNull(orders.cancelRequestedAt),
        ),
      )
      .returning({ id: orders.id, externalOrderId: orders.externalOrderId });
    // Sequential on purpose: one connection holds the transaction.
    for (const order of started) {
      await notifySuppliers(transaction, order, change.now);
    }
    return started.length;
  });
}

/**
 * The marketplace reports these orders without a request to cancel: any still open here was
 * refused, withdrawn or accepted, even when its notice was lost. Returns how many ended.
 */
export async function endCancelRequests(
  database: Database,
  change: ReturnReviewChange,
): Promise<number> {
  if (change.externalOrderIds.length === 0) {
    return 0;
  }
  const ended = await database
    .update(orders)
    .set({ cancelRequestedAt: null })
    .where(
      and(
        eq(orders.storeConnectionId, change.storeConnectionId),
        inArray(orders.externalOrderId, [...change.externalOrderIds]),
        isNotNull(orders.cancelRequestedAt),
      ),
    )
    .returning({ id: orders.id });
  return ended.length;
}

/**
 * An open request to cancel, read from the order itself: it leaves the bell when the marketplace
 * decides. The reseller reads its orders; a supplier, the parcels it must not post.
 */
export type CancelRequestedEvent = {
  kind: "cancel_requested";
  /** The reseller's order, or the supplier's parcel. */
  entityId: string;
  at: Date;
  externalOrderId: string;
} & ({ viewer: "reseller"; stage: CancelRequestStage } | { viewer: "supplier" });

interface CancelRequestQuery {
  tenantId: string;
  limit: number;
}

const requestedAt = sql<Date>`${orders.cancelRequestedAt}`.mapWith(orders.cancelRequestedAt);

/** Every item is the reseller's own stock, as the orders list reads it. */
const ownItemsOnly = sql<boolean>`not exists (
  select 1 from ${orderItems}
  left join ${supplierProducts} on ${supplierProducts.id} = ${orderItems.supplierProductId}
  left join ${suppliers} on ${suppliers.id} = ${supplierProducts.supplierId}
  where ${orderItems.orderId} = ${orders.id}
    and coalesce(${suppliers.catalogKind}::text, '') <> 'seller'
)`;

/** The parcels of these orders that count for the stage, by order. */
async function parcelsOf(database: Database, orderIds: readonly string[]) {
  const parcels = await database
    .select({
      orderId: orderShipments.orderId,
      catalogKind: suppliers.catalogKind,
      waitingToShip: sql<boolean>`${inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES])}`,
      paymentDue: sql<boolean>`${supplierPaymentDue()}`,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(inArray(orderShipments.orderId, [...orderIds]), ne(orderShipments.status, "cancelled")),
    );
  const parcelsByOrder = new Map<string, typeof parcels>();
  for (const parcel of parcels) {
    const sameOrder = parcelsByOrder.get(parcel.orderId) ?? [];
    sameOrder.push(parcel);
    parcelsByOrder.set(parcel.orderId, sameOrder);
  }
  return parcelsByOrder;
}

async function resellerCancelRequests(
  database: Database,
  query: CancelRequestQuery,
): Promise<CancelRequestedEvent[]> {
  const requested = await database
    .select({
      entityId: orders.id,
      externalOrderId: orders.externalOrderId,
      at: requestedAt,
      orderStatus: orders.status,
      ownItemsOnly,
    })
    .from(orders)
    // A single-table query writes bare column names, which are ambiguous inside `ownItemsOnly`.
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(
      and(
        eq(orders.tenantId, query.tenantId),
        isNotNull(orders.cancelRequestedAt),
        notInArray(orders.status, [...UNDONE_STATUSES]),
      ),
    )
    .orderBy(asc(orders.cancelRequestedAt))
    .limit(query.limit);
  if (requested.length === 0) {
    return [];
  }
  const parcelsByOrder = await parcelsOf(
    database,
    requested.map((order) => order.entityId),
  );
  return requested.map(({ orderStatus, ownItemsOnly: onlyOwnItems, ...order }) => ({
    ...order,
    kind: "cancel_requested" as const,
    viewer: "reseller" as const,
    stage: cancelRequestStage({
      orderStatus,
      ownItemsOnly: onlyOwnItems,
      parcels: parcelsByOrder.get(order.entityId) ?? [],
    }),
  }));
}

async function supplierCancelRequests(
  database: Database,
  query: CancelRequestQuery,
): Promise<CancelRequestedEvent[]> {
  const rows = await database
    .select({
      entityId: orderShipments.id,
      externalOrderId: orders.externalOrderId,
      at: requestedAt,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(suppliers.organizationId, query.tenantId),
        eq(suppliers.catalogKind, "supplier"),
        inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
        isNotNull(orders.cancelRequestedAt),
        notInArray(orders.status, [...UNDONE_STATUSES]),
      ),
    )
    .orderBy(asc(orders.cancelRequestedAt))
    .limit(query.limit);
  return rows.map((row) => ({
    ...row,
    kind: "cancel_requested" as const,
    viewer: "supplier" as const,
  }));
}

/** The tenant's open requests to cancel, as reseller and as supplier, oldest first. */
export async function cancelRequestedEvents(
  database: Database,
  query: CancelRequestQuery,
): Promise<CancelRequestedEvent[]> {
  const [asReseller, asSupplier] = await Promise.all([
    resellerCancelRequests(database, query),
    supplierCancelRequests(database, query),
  ]);
  return [...asReseller, ...asSupplier];
}
