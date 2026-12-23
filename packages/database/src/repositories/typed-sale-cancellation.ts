import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { reversedAtOfKnownOrder } from "@sellbridge/shared/sale-date";
import { DISPATCHED_FULFILLMENT_STATUSES } from "@sellbridge/shared/schemas";
import { and, eq, exists, inArray, not } from "drizzle-orm";
import type { Database, DatabaseExecutor, Transaction } from "../client.ts";
import { orderItems, orders, orderShipments, storeConnections } from "../schema/index.ts";
import { recordApiEvent } from "./api-events.ts";
import { syncMarketplaceRefund } from "./marketplace-refunds.ts";
import { recordOrderStatusChange } from "./order-status-changes.ts";
import { cancelQueuedParcelsOfCancelledSale } from "./sale-cancellation.ts";
import { applyStockMoves, reserveShortItems } from "./stock-reservations.ts";

type Order = typeof orders.$inferSelect;

function dispatchedParcels(executor: DatabaseExecutor, orderId: string | typeof orders.id) {
  return executor
    .select({ id: orderShipments.id })
    .from(orderShipments)
    .where(
      and(
        eq(orderShipments.orderId, orderId),
        inArray(orderShipments.status, [...DISPATCHED_FULFILLMENT_STATUSES]),
      ),
    );
}

/** Whether the order page offers "Cancelar venda": typed by hand, and no parcel left yet. */
export async function canCancelTypedSale(
  database: Database,
  tenantId: string,
  orderId: string,
): Promise<boolean> {
  const [order] = await database
    .select({ id: orders.id })
    .from(orders)
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.tenantId, tenantId),
        eq(storeConnections.manual, true),
        eq(orders.status, "paid"),
        not(exists(dispatchedParcels(database, orders.id))),
      ),
    );
  return order !== undefined;
}

async function lockTypedSale(
  transaction: Transaction,
  tenantId: string,
  orderId: string,
): Promise<Order> {
  const [order] = await transaction
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.tenantId, tenantId)))
    .for("update");
  if (order === undefined) {
    throw notFoundError(
      "Pedido não encontrado. Atualize a página e abra o pedido de novo pela lista.",
    );
  }
  const [store] = await transaction
    .select({ manual: storeConnections.manual })
    .from(storeConnections)
    .where(eq(storeConnections.id, order.storeConnectionId));
  if (store?.manual !== true) {
    throw conflictError(
      "Esta venda veio da sua loja. Cancele por lá, e o pedido é cancelado aqui também.",
    );
  }
  return order;
}

/** The order row is locked, so no parcel is created or dispatched between this and the writes. */
async function assertNothingLeft(transaction: Transaction, order: Order): Promise<void> {
  const [dispatched] = await dispatchedParcels(transaction, order.id);
  if (order.status !== "paid" || dispatched !== undefined) {
    throw conflictError(
      "O pacote desta venda já saiu, então ela não pode mais ser cancelada aqui. Se ele voltar, registre a devolução no pedido.",
    );
  }
}

async function writeCancellation(transaction: Transaction, order: Order): Promise<number> {
  const status = "cancelled";
  const { id: orderId, tenantId } = order;
  await transaction
    .update(orders)
    .set({
      status,
      freeSaleSlot: null,
      reversedAt: reversedAtOfKnownOrder({
        reversedAt: order.reversedAt,
        paidAt: order.paidAt,
        status,
        now: new Date(),
      }),
    })
    .where(eq(orders.id, orderId));
  await recordOrderStatusChange(transaction, { tenantId, orderId, status });
  await cancelQueuedParcelsOfCancelledSale(transaction, order, "reseller");
  const stockMoves = await applyStockMoves(transaction, orderId, status);
  await syncMarketplaceRefund(transaction, {
    tenantId,
    orderId,
    status,
    totalCents: order.totalCents,
  });
  // Last, so the stock moves never hold the event sequence lock (see `announceOrderChange`).
  await recordApiEvent(transaction, {
    tenantId,
    type: "order.status_changed",
    data: {
      orderId,
      externalOrderId: order.externalOrderId,
      storeId: order.storeConnectionId,
      status,
      previousStatus: order.status,
      totalCents: order.totalCents,
      orderedAt: order.orderedAt.toISOString(),
    },
  });
  return stockMoves;
}

/** Offers the units given back to paid orders of the same products that were short of stock. */
async function reuseReleasedStock(database: Database, orderId: string): Promise<number> {
  const items = await database
    .selectDistinct({ productId: orderItems.supplierProductId })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));
  return reserveShortItems(
    database,
    items.flatMap((item) => (item.productId === null ? [] : [item.productId])),
  );
}

/**
 * Cancels a sale the reseller typed by hand, which no marketplace will ever cancel: its parcels
 * still with the supplier are cancelled, the held stock comes back, and the sale leaves the
 * revenue and gives back its free sale. Cancelling it again changes nothing. Returns how many
 * stock moves happened; above zero, sync the marketplaces.
 *
 * @throws {AppError} `NOT_FOUND` for an order of another reseller; `CONFLICT` for a sale brought
 * by a connected store or one whose parcel already left.
 */
export async function cancelTypedSale(
  database: Database,
  tenantId: string,
  orderId: string,
): Promise<number> {
  const stockMoves = await database.transaction(async (transaction) => {
    const order = await lockTypedSale(transaction, tenantId, orderId);
    if (order.status === "cancelled") {
      return 0;
    }
    await assertNothingLeft(transaction, order);
    return writeCancellation(transaction, order);
  });
  if (stockMoves === 0) {
    return 0;
  }
  return stockMoves + (await reuseReleasedStock(database, orderId));
}
