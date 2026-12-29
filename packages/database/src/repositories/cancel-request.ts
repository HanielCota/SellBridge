import {
  cancelRequestStage,
  type CancelRequestStage,
} from "@sellbridge/shared/buyer-cancel-request";
import { supplierCancelRequestContent } from "@sellbridge/shared/notification-events";
import { SUPPLIER_QUEUE_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { Database, Transaction } from "../client.ts";
import {
  orderItems,
  orders,
  orderShipments,
  storeConnections,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import { releaseHeldParcels } from "./cancel-request-release.ts";
import { notifyWorkspace } from "./notification-producers.ts";
import type { ReturnReviewChange } from "./return-review.ts";
import { supplierPaymentDue } from "./supplier-payments-due.ts";

/** The sale is over: a request to cancel has nothing left to decide. */
const UNDONE_STATUSES = ["cancelled", "returned"] as const;

/** For queries that already leave out the orders without a request. */
const requestedAt = sql<Date>`${orders.cancelRequestedAt}`.mapWith(orders.cancelRequestedAt);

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

/** No parcel of the order was told it may be posted after `readAt`. */
function notReleasedSince(readAt: Date) {
  return sql`not exists (
    select 1 from ${orderShipments}
    where ${orderShipments.orderId} = ${orders.id}
      and ${orderShipments.postingReleasedAt} > ${readAt.toISOString()}::timestamptz
  )`;
}

/**
 * The buyers of these orders asked to cancel and the marketplace has not decided. Repeating it
 * changes nothing and tells nobody twice; an order SellBridge does not have, or already undone, is
 * left out, and so is one released after `change.now` (when the marketplace was read): that read
 * is older than the decision. Returns how many requests started.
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
          notReleasedSince(change.now),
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
 * The marketplace reports these orders without a request to cancel: any opened here before
 * `change.now` (when the marketplace was read) was refused, withdrawn or accepted, even when its
 * notice was lost. A newer one is news the read did not have yet, so it stays. The supplier gets
 * back the time it was held (`releaseHeldParcels`). Returns the orders still to be posted.
 *
 * @param reason - `return` when the buyer is sending the goods back: nobody is told to post.
 */
export async function endCancelRequests(
  database: Database,
  change: ReturnReviewChange,
  reason: "kept" | "return" = "kept",
): Promise<{ id: string }[]> {
  if (change.externalOrderIds.length === 0) {
    return [];
  }
  return database.transaction(async (transaction) => {
    const open = await transaction
      .select({
        id: orders.id,
        externalOrderId: orders.externalOrderId,
        status: orders.status,
        requestedAt,
      })
      .from(orders)
      .where(
        and(
          eq(orders.storeConnectionId, change.storeConnectionId),
          inArray(orders.externalOrderId, [...change.externalOrderIds]),
          lte(orders.cancelRequestedAt, change.now),
        ),
      )
      .orderBy(asc(orders.id))
      .for("update");
    const kept: { id: string }[] = [];
    // Sequential on purpose: one connection holds the transaction.
    for (const order of open) {
      const saleGoesOn = reason === "kept" && order.status === "paid";
      await transaction
        .update(orders)
        .set({ cancelRequestedAt: null })
        .where(eq(orders.id, order.id));
      await releaseHeldParcels(transaction, {
        order,
        requestedAt: order.requestedAt,
        now: change.now,
        saleGoesOn,
      });
      if (saleGoesOn) {
        kept.push({ id: order.id });
      }
    }
    return kept;
  });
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

/**
 * A parcel that may be posted again: the marketplace kept the sale. Gone once it leaves. The
 * supplier reads its parcels; the reseller, the orders it posts from its own stock.
 */
export interface CancelRefusedEvent {
  kind: "cancel_refused";
  viewer: "reseller" | "supplier";
  /** The reseller's order, or the supplier's parcel. */
  entityId: string;
  at: Date;
  externalOrderId: string;
}

export async function cancelRefusedEvents(
  database: Database,
  query: CancelRequestQuery,
): Promise<CancelRefusedEvent[]> {
  const rows = await database
    .select({
      shipmentId: orderShipments.id,
      orderId: orders.id,
      catalogKind: suppliers.catalogKind,
      externalOrderId: orders.externalOrderId,
      at: sql<Date>`${orderShipments.postingReleasedAt}`.mapWith(orderShipments.postingReleasedAt),
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        or(
          and(eq(suppliers.organizationId, query.tenantId), eq(suppliers.catalogKind, "supplier")),
          and(eq(orderShipments.tenantId, query.tenantId), eq(suppliers.catalogKind, "seller")),
        ),
        inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
        isNotNull(orderShipments.postingReleasedAt),
        isNull(orders.cancelRequestedAt),
        eq(orders.status, "paid"),
      ),
    )
    .orderBy(desc(orderShipments.postingReleasedAt))
    .limit(query.limit);
  return rows.map(({ shipmentId, orderId, catalogKind, ...row }) => {
    const ownStock = catalogKind === "seller";
    return {
      ...row,
      kind: "cancel_refused" as const,
      viewer: ownStock ? ("reseller" as const) : ("supplier" as const),
      entityId: ownStock ? orderId : shipmentId,
    };
  });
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
