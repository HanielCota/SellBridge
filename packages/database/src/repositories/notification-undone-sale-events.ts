import { COMING_BACK_PARCEL_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { and, desc, eq, exists, gte, inArray, or } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orders, orderShipments, suppliers } from "../schema/index.ts";
import { supplierTabFor } from "./marketplace-claims.ts";

const UNDONE_ORDER_STATUSES = ["cancelled", "returned"] as const;

/** The parcel left before its sale was cancelled or returned, so it comes back to the supplier. */
export const parcelComingBack = or(
  and(
    eq(orders.status, "cancelled"),
    inArray(orderShipments.status, [...COMING_BACK_PARCEL_STATUSES.cancelled]),
  ),
  and(
    eq(orders.status, "returned"),
    inArray(orderShipments.status, [...COMING_BACK_PARCEL_STATUSES.returned]),
  ),
);

/**
 * A sale returned or cancelled after a parcel left the supplier: the reseller reads that the sale
 * was undone, the supplier that the product comes back. Dated when the sale was first seen undone.
 */
export interface SaleUndoneEvent {
  kind: "sale_undone";
  /** The reseller's order, or the supplier's parcel. */
  entityId: string;
  at: Date;
  externalOrderId: string;
  undo: (typeof UNDONE_ORDER_STATUSES)[number];
  viewer: "reseller" | "supplier";
  /** The supplier's orders tab that holds the parcel; null on the reseller's entry. */
  supplierTab: string | null;
}

interface UndoneSaleQuery {
  tenantId: string;
  since: Date;
  limit: number;
}

/** The tenant's undone sales (as reseller) and the parcels coming back to it (as supplier). */
export async function saleUndoneEvents(
  database: Database,
  query: UndoneSaleQuery,
): Promise<SaleUndoneEvent[]> {
  const [asReseller, asSupplier] = await Promise.all([
    resellerUndoneSales(database, query),
    supplierParcelsComingBack(database, query),
  ]);
  return [...asReseller, ...asSupplier];
}

async function resellerUndoneSales(
  database: Database,
  query: UndoneSaleQuery,
): Promise<SaleUndoneEvent[]> {
  // Only a supplier's parcel: the reseller's own stock comes back to her, not to a supplier.
  const leftParcel = database
    .select({ id: orderShipments.id })
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(orderShipments.orderId, orders.id),
        eq(suppliers.catalogKind, "supplier"),
        parcelComingBack,
      ),
    );
  const rows = await database
    .select({
      entityId: orders.id,
      externalOrderId: orders.externalOrderId,
      undo: orders.status,
      reversedAt: orders.reversedAt,
    })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, query.tenantId),
        gte(orders.reversedAt, query.since),
        exists(leftParcel),
      ),
    )
    .orderBy(desc(orders.reversedAt))
    .limit(query.limit);
  return rows.flatMap((row) => toEvent(row, null));
}

async function supplierParcelsComingBack(
  database: Database,
  query: UndoneSaleQuery,
): Promise<SaleUndoneEvent[]> {
  const rows = await database
    .select({
      entityId: orderShipments.id,
      externalOrderId: orders.externalOrderId,
      undo: orders.status,
      reversedAt: orders.reversedAt,
      parcelStatus: orderShipments.status,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(suppliers.organizationId, query.tenantId),
        eq(suppliers.catalogKind, "supplier"),
        parcelComingBack,
        gte(orders.reversedAt, query.since),
      ),
    )
    .orderBy(desc(orders.reversedAt))
    .limit(query.limit);
  return rows.flatMap(({ parcelStatus, ...row }) => toEvent(row, supplierTabFor(parcelStatus)));
}

/** The entry for the reseller (no supplier tab) or for the supplier (the tab of its parcel). */
function toEvent(
  row: { entityId: string; externalOrderId: string; undo: string; reversedAt: Date | null },
  supplierTab: string | null,
): SaleUndoneEvent[] {
  const undo = UNDONE_ORDER_STATUSES.find((status) => status === row.undo);
  if (undo === undefined || row.reversedAt === null) {
    return [];
  }
  return [
    {
      kind: "sale_undone",
      entityId: row.entityId,
      at: row.reversedAt,
      externalOrderId: row.externalOrderId,
      undo,
      viewer: supplierTab === null ? "reseller" : "supplier",
      supplierTab,
    },
  ];
}
