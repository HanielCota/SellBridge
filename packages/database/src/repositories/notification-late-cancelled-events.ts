import { LATE_CANCEL_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { and, desc, eq, gte } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orders, orderShipments, shipmentEvents, suppliers } from "../schema/index.ts";

/**
 * SellBridge cancelled a paid parcel the supplier did not ship in time: the supplier must read it
 * before posting, because the money already went back to the reseller.
 */
export interface ParcelLateCancelledEvent {
  kind: "parcel_late_cancelled";
  /** The supplier's parcel. */
  entityId: string;
  at: Date;
  externalOrderId: string;
}

/** The parcels of the tenant's own supplier account cancelled for lateness, newest first. */
export async function parcelLateCancelledEvents(
  database: Database,
  query: { tenantId: string; since: Date; limit: number },
): Promise<ParcelLateCancelledEvent[]> {
  const rows = await database
    .select({
      entityId: orderShipments.id,
      at: shipmentEvents.createdAt,
      externalOrderId: orders.externalOrderId,
    })
    .from(shipmentEvents)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentEvents.shipmentId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(suppliers.organizationId, query.tenantId),
        eq(suppliers.catalogKind, "supplier"),
        eq(orderShipments.status, "cancelled"),
        eq(shipmentEvents.status, "cancelled"),
        eq(shipmentEvents.note, LATE_CANCEL_NOTE),
        gte(shipmentEvents.createdAt, query.since),
      ),
    )
    .orderBy(desc(shipmentEvents.createdAt))
    .limit(query.limit);
  return rows.map((row) => ({ ...row, kind: "parcel_late_cancelled" as const }));
}
