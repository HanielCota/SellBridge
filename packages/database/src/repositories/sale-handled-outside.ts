import { and, eq } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orders, orderShipments } from "../schema/index.ts";
import { recordApiEvent } from "./api-events.ts";
import type { DispatchedOrderStatus } from "./marketplace-order-parcel.ts";
import { recordOrderStatusChange } from "./order-status-changes.ts";
import { applyStockMoves } from "./stock-reservations.ts";

export interface SaleHandledOutside {
  readonly tenantId: string;
  readonly orderId: string;
  readonly status: DispatchedOrderStatus;
}

/**
 * Moves a paid sale that never went to a supplier here to where its parcel already is, so it
 * stops asking to be forwarded. False when the sale is no longer paid or has a parcel here.
 */
export async function settleSaleHandledOutside(
  database: Database,
  sale: SaleHandledOutside,
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    const [order] = await transaction
      .select()
      .from(orders)
      .where(and(eq(orders.id, sale.orderId), eq(orders.tenantId, sale.tenantId)))
      .for("update");
    if (order === undefined || order.status !== "paid") {
      return false;
    }
    const parcels = await transaction.$count(orderShipments, eq(orderShipments.orderId, order.id));
    if (parcels > 0) {
      return false;
    }
    await transaction
      .update(orders)
      .set({
        status: sale.status,
        deliveredAt: sale.status === "delivered" ? new Date() : order.deliveredAt,
      })
      .where(eq(orders.id, order.id));
    await applyStockMoves(transaction, order.id, sale.status);
    await recordOrderStatusChange(transaction, {
      tenantId: order.tenantId,
      orderId: order.id,
      status: sale.status,
    });
    await recordApiEvent(transaction, {
      tenantId: order.tenantId,
      type: "order.status_changed",
      data: {
        orderId: order.id,
        externalOrderId: order.externalOrderId,
        storeId: order.storeConnectionId,
        status: sale.status,
        previousStatus: order.status,
        totalCents: order.totalCents,
        orderedAt: order.orderedAt.toISOString(),
      },
    });
    return true;
  });
}
