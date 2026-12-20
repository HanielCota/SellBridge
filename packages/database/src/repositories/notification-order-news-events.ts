import { BOX_INVOICE_KINDS } from "@sellbridge/shared/supplier-invoice";
import { and, desc, eq, gte, inArray, notInArray } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orders, orderShipments, shipmentInvoices, suppliers } from "../schema/index.ts";

/*
 * Bell entries for order news that no longer goes out by e-mail: a parcel's note issued and an
 * order delivered. Kept apart from `notifications.ts`, which is at its size limit.
 */

/** The supplier's note for a parcel (the one in the box) was authorized. */
export interface InvoiceIssuedEvent {
  kind: "invoice_issued";
  /** The order, so the entry opens its page, where the XML and DANFE are. */
  entityId: string;
  invoiceId: string;
  at: Date;
  externalOrderId: string;
  supplierName: string;
  invoiceNumber: string | null;
}

/** The buyer received the order. */
export interface OrderDeliveredEvent {
  kind: "order_delivered";
  /** The order. */
  entityId: string;
  at: Date;
  externalOrderId: string;
}

interface OrderNewsQuery {
  tenantId: string;
  since: Date;
  limit: number;
}

/** Notes authorized for the reseller's parcels, the same ones the e-mail used to carry. */
export async function invoiceIssuedEvents(
  database: Database,
  query: OrderNewsQuery,
): Promise<InvoiceIssuedEvent[]> {
  const rows = await database
    .select({
      entityId: orderShipments.orderId,
      invoiceId: shipmentInvoices.id,
      authorizedAt: shipmentInvoices.authorizedAt,
      externalOrderId: orders.externalOrderId,
      supplierName: suppliers.name,
      invoiceNumber: shipmentInvoices.number,
    })
    .from(shipmentInvoices)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentInvoices.shipmentId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, shipmentInvoices.supplierId))
    .where(
      and(
        eq(orderShipments.tenantId, query.tenantId),
        eq(shipmentInvoices.status, "authorized"),
        inArray(shipmentInvoices.kind, [...BOX_INVOICE_KINDS]),
        gte(shipmentInvoices.authorizedAt, query.since),
      ),
    )
    .orderBy(desc(shipmentInvoices.authorizedAt))
    .limit(query.limit);
  return rows.flatMap(({ authorizedAt, ...row }) =>
    authorizedAt === null ? [] : [{ ...row, kind: "invoice_issued" as const, at: authorizedAt }],
  );
}

/**
 * Orders the buyer received lately; the reviews still wait in their own entry. A sale returned or
 * cancelled since has its own entry instead (`saleUndoneEvents`).
 */
export async function orderDeliveredEvents(
  database: Database,
  query: OrderNewsQuery,
): Promise<OrderDeliveredEvent[]> {
  const rows = await database
    .select({
      entityId: orders.id,
      deliveredAt: orders.deliveredAt,
      externalOrderId: orders.externalOrderId,
    })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, query.tenantId),
        gte(orders.deliveredAt, query.since),
        notInArray(orders.status, ["cancelled", "returned"]),
      ),
    )
    .orderBy(desc(orders.deliveredAt))
    .limit(query.limit);
  return rows.flatMap(({ deliveredAt, ...row }) =>
    deliveredAt === null ? [] : [{ ...row, kind: "order_delivered" as const, at: deliveredAt }],
  );
}
