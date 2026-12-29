import {
  DISPATCHED_FULFILLMENT_STATUSES,
  type FulfillmentStatus,
} from "@sellbridge/shared/schemas";
import {
  PAYABLE_FULFILLMENT_STATUSES,
  PAYABLE_ORDER_STATUSES,
  STARTED_PAYMENT_STATUSES,
} from "@sellbridge/shared/shipment-payments";
import { SUPPLIER_QUEUE_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { and, count, eq, gt, inArray, not, notInArray, or, type SQL, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  orderItems,
  orders,
  orderShipments,
  shipmentPayments,
  suppliers,
} from "../schema/index.ts";
import { receivingAccountApproved } from "./sql/sellable.ts";
import { orderCancelRequested } from "./shipment-timing.ts";
import { parcelOutOfStock } from "./supplier-auto-accept.ts";

/** What the parcel's items cost the reseller, in cents, by the costs kept on the order. */
export const parcelCostCents = sql<number>`(
  select coalesce(sum(${orderItems.unitCostCents}::bigint * (entry.item->>'quantity')::bigint), 0)
  from jsonb_array_elements(${orderShipments.items}) as entry(item)
  join ${orderItems} on ${orderItems.id}::text = entry.item->>'orderItemId'
    and ${orderItems.orderId} = ${orderShipments.orderId}
)`.mapWith(Number);

const paymentStarted = sql`exists (
  select 1 from ${shipmentPayments}
  where ${shipmentPayments.shipmentId} = ${orderShipments.id}
    and ${inArray(shipmentPayments.status, [...STARTED_PAYMENT_STATUSES])}
)`;

/**
 * The reseller owes the parcel's supplier: a sale still standing, a parcel on its way or
 * delivered, and no payment made. `isParcelEligibleForPayment` in the web app reads the same
 * rule. Needs `order_shipments`, `orders` and `suppliers` in the FROM clause.
 */
export function supplierPaymentOwed(): SQL {
  const owed = and(
    eq(suppliers.catalogKind, "supplier"),
    inArray(orders.status, [...PAYABLE_ORDER_STATUSES]),
    inArray(orderShipments.status, [...PAYABLE_FULFILLMENT_STATUSES]),
    gt(parcelCostCents, 0),
    not(paymentStarted),
  );
  if (owed === undefined) {
    throw new Error("The condition of an owed supplier payment came out empty");
  }
  return owed;
}

/**
 * An owed parcel the reseller can pay now: its supplier has where to receive, and the parcel left
 * or has every item (while one is missing, the order page asks to wait instead of paying).
 */
export function supplierPaymentDue(): SQL {
  const due = and(
    supplierPaymentOwed(),
    receivingAccountApproved(),
    or(inArray(orderShipments.status, [...DISPATCHED_FULFILLMENT_STATUSES]), not(parcelOutOfStock)),
  );
  if (due === undefined) {
    throw new Error("The condition of a due supplier payment came out empty");
  }
  return due;
}

/**
 * A due payment the reseller is asked to make now: while the marketplace decides on a
 * cancellation and the parcel is still with the supplier, it is told to wait instead.
 */
export function supplierPaymentToMake(): SQL {
  const toMake = and(
    supplierPaymentDue(),
    or(notInArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]), not(orderCancelRequested)),
  );
  if (toMake === undefined) {
    throw new Error("The condition of a supplier payment to make came out empty");
  }
  return toMake;
}

/** What resellers still owe one supplier. */
export interface SupplierReceivables {
  parcels: number;
  /** The products' cost, before SellBridge's share. */
  amountCents: number;
  /** The same parcels by where they are. */
  withSupplier: number;
  shipped: number;
  delivered: number;
}

function parcelsIn(statuses: readonly FulfillmentStatus[]) {
  return sql<number>`count(*) filter (where ${inArray(orderShipments.status, [...statuses])})`.mapWith(
    Number,
  );
}

export async function sumSupplierReceivables(
  database: Database,
  supplierId: string,
): Promise<SupplierReceivables> {
  const [row] = await database
    .select({
      parcels: count(),
      amountCents: sql<number>`coalesce(sum(${parcelCostCents}), 0)`.mapWith(Number),
      withSupplier: parcelsIn(SUPPLIER_QUEUE_STATUSES),
      shipped: parcelsIn(["shipped"]),
      delivered: parcelsIn(["delivered"]),
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(and(eq(orderShipments.supplierId, supplierId), supplierPaymentOwed()));
  return row ?? { parcels: 0, amountCents: 0, withSupplier: 0, shipped: 0, delivered: 0 };
}
