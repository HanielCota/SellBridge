import { SHIPMENT_ACTORS } from "@sellbridge/shared/schemas";
import { BLOCKED_ORDER_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { SUPPLIER_OUT_OF_STOCK_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { Database, Transaction } from "../client.ts";
import { orders, orderShipments, shipmentEvents, suppliers } from "../schema/index.ts";
import { syncOrderFromShipments } from "./fulfillment-status.ts";
import { preparationHold } from "./shipment-timing.ts";

/** What the history says when SellBridge accepts a parcel for its supplier. */
export const AUTO_ACCEPT_NOTE = "Aceito automaticamente: o pedido está pago e liberado para envio.";

/** One sweep round accepts at most this many parcels, so a backlog never holds the worker long. */
export const AUTO_ACCEPT_BATCH_LIMIT = 50;

/** An item of the parcel is paid but short in stock (`stock-reservation.ts`, state "short"). */
export const parcelHasShortItem = sql<boolean>`exists (
  select 1 from order_items short_item
  where short_item.order_id = ${orderShipments.orderId}
    and short_item.stock_state = 'short'
    and short_item.id::text in (
      select parcel_item ->> 'orderItemId' from jsonb_array_elements(${orderShipments.items}) parcel_item
    )
)`;

/** The supplier's "Sem estoque" mark is the parcel's latest history entry. */
export const parcelMarkedOutOfStock = sql<boolean>`coalesce((
  select latest.note from shipment_events latest
  where latest.shipment_id = ${orderShipments.id}
  order by latest.created_at desc
  limit 1
) = ${SUPPLIER_OUT_OF_STOCK_NOTE}, false)`;

/** Short in stock either way: the reservation says so, or the supplier did. */
export const parcelOutOfStock = sql<boolean>`(${parcelHasShortItem} or ${parcelMarkedOutOfStock})`;

const BLOCKED_ORDER_LIST = sql.raw(
  BLOCKED_ORDER_STATUSES.map((status) => `'${status}'`).join(", "),
);

/**
 * A parcel SellBridge accepts for its supplier: still waiting for the accept, of a public
 * supplier (own catalog parcels start accepted), sale released, not held for the receiving
 * account or the payment, and nothing short in stock. Needs `order_shipments`, `orders` and
 * `suppliers` in the FROM clause.
 */
const autoAcceptable: SQL = sql`(
  ${orderShipments.status} = 'forwarded'
  and ${suppliers.catalogKind} = 'supplier'
  and ${orders.status} not in (${BLOCKED_ORDER_LIST})
  and ${preparationHold} is null
  and not ${parcelOutOfStock}
)`;

function candidatesQuery(executor: Database | Transaction, filter: SQL | undefined, limit: number) {
  return executor
    .select({ id: orderShipments.id, orderId: orderShipments.orderId })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(and(autoAcceptable, filter))
    .orderBy(asc(orderShipments.createdAt))
    .limit(limit);
}

/**
 * Accepts one parcel if it still qualifies, under the order lock every shipment write takes, so
 * a supplier or reseller writing at the same time cannot race it. Returns whether it accepted.
 */
async function acceptOne(database: Database, candidate: { id: string; orderId: string }) {
  return database.transaction(async (transaction) => {
    const [order] = await transaction
      .select()
      .from(orders)
      .where(eq(orders.id, candidate.orderId))
      .for("update");
    if (order === undefined) {
      return false;
    }
    const [still] = await candidatesQuery(transaction, eq(orderShipments.id, candidate.id), 1);
    if (still === undefined) {
      return false;
    }
    await transaction
      .update(orderShipments)
      .set({ status: "accepted", updatedAt: new Date() })
      .where(and(eq(orderShipments.id, candidate.id), eq(orderShipments.status, "forwarded")));
    await transaction.insert(shipmentEvents).values({
      shipmentId: candidate.id,
      status: "accepted",
      actor: SHIPMENT_ACTORS.sellbridge,
      note: AUTO_ACCEPT_NOTE,
    });
    await syncOrderFromShipments(transaction, order);
    return true;
  });
}

/**
 * Accepts, for their suppliers, the parcels that are paid and released: those of one order right
 * after its forward, or the oldest ones across every order in the worker's sweep (released later
 * by the payment, the receiving account or a restock). A parcel held, of a sale not released,
 * short in stock or marked "Sem estoque" is skipped and stays waiting.
 *
 * @returns The ids of the parcels accepted now.
 */
export async function acceptReleasedShipments(
  database: Database,
  options: { orderId?: string; limit?: number } = {},
): Promise<string[]> {
  const filter =
    options.orderId === undefined ? undefined : eq(orderShipments.orderId, options.orderId);
  const candidates = await candidatesQuery(
    database,
    filter,
    options.limit ?? AUTO_ACCEPT_BATCH_LIMIT,
  );
  const accepted: string[] = [];
  // One parcel after the other: each takes its order's lock on its own.
  for (const candidate of candidates) {
    if (await acceptOne(database, candidate)) {
      accepted.push(candidate.id);
    }
  }
  return accepted;
}
