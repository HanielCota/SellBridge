import { SHIPMENT_ACTORS, type Marketplace } from "@sellbridge/shared/schemas";
import {
  LABEL_MARKETPLACES,
  LABEL_STATUSES,
  type SupplierLabelState,
} from "@sellbridge/shared/supplier-order-labels";
import { SUPPLIER_QUEUE_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import type { SupplierPaymentFilter } from "@sellbridge/shared/supplier-panel-orders-schema";
import { BLOCKED_ORDER_STATUSES } from "@sellbridge/shared/supplier-panel-orders-tabs";
import type { InvoiceStatus } from "@sellbridge/shared/supplier-invoice";
import {
  and,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  orders,
  orderShipments,
  shipmentEvents,
  shipmentInvoices,
  shipmentPayments,
  storeConnections,
  suppliers,
} from "../schema/index.ts";
import {
  acceptHours,
  dispatchHours,
  effectiveDispatchDeadlineAt,
  dispatchLateAt,
  preparationHold,
  supplierClockStartedAt,
} from "./shipment-timing.ts";
import { resellerLabelFormatSql } from "./shipment-label-files.ts";
import { containsPattern } from "./sql/search-pattern.ts";
import { parcelOutOfStock } from "./supplier-auto-accept.ts";

/**
 * SQL twins of `shared/domain/supplier-panel-orders.ts`, so the queue can be sorted and paged by
 * the database. The repository test checks that this order matches `compareQueueUrgency`.
 */

const acceptAt = sql`(${supplierClockStartedAt} + ${acceptHours} * interval '1 hour')`;
const dispatchAt = sql`coalesce(${dispatchLateAt(effectiveDispatchDeadlineAt)}, ${supplierClockStartedAt} + ${dispatchHours} * interval '1 hour')`;

const QUEUE_LIST = sql.raw(SUPPLIER_QUEUE_STATUSES.map((status) => `'${status}'`).join(","));

const BLOCKED_LIST = sql.raw(BLOCKED_ORDER_STATUSES.map((status) => `'${status}'`).join(","));

/**
 * When the parcel's next step turns late; null outside the queue, for a sale not released for
 * shipping and for a parcel waiting for the receiving account or the payment, as
 * `describeQueueEntry` says. `least` skips nulls.
 */
export const queueDueAt = sql<Date | null>`(case
  when ${orders.status} in (${BLOCKED_LIST}) then null
  when ${preparationHold} is not null then null
  when ${orderShipments.status} = 'forwarded' then least(${acceptAt}, ${dispatchAt})
  when ${orderShipments.status} in (${QUEUE_LIST}) then ${dispatchAt}
end)`;

export function overdueAt(now: Date): SQL<boolean> {
  return sql<boolean>`coalesce(${queueDueAt} <= ${now.toISOString()}::timestamptz, false)`;
}

/**
 * The note `noteSupplierEmailFailed` (auto-forward.ts) writes when the order e-mail bounced.
 * Kept in sync by the repository test, which writes it through that function.
 */
const SUPPLIER_EMAIL_FAILED_NOTE =
  "O e-mail ao fornecedor não foi enviado. Gere um novo link e envie a ele.";

/** Only a parcel still waiting for the accept: once accepted, the supplier clearly got it. */
export const emailFailed = sql<boolean>`(${orderShipments.status} = 'forwarded' and exists (
  select 1 from ${shipmentEvents}
  where ${shipmentEvents.shipmentId} = ${orderShipments.id}
    and ${shipmentEvents.actor} = ${SHIPMENT_ACTORS.sellbridge}
    and ${shipmentEvents.note} = ${SUPPLIER_EMAIL_FAILED_NOTE}
))`;

export const orderBlocked = inArray(orders.status, [...BLOCKED_ORDER_STATUSES]);

/** The supplier must connect its receiving account before this parcel can move. */
const waitsForReceivingAccount = sql<boolean>`coalesce(${preparationHold} = 'receiving_account', false)`;

/** The buyer asked to cancel: the parcel must not be posted until the marketplace decides. */
const waitsForCancelDecision = sql<boolean>`coalesce(${preparationHold} = 'buyer_cancel_request', false)`;

/** The status of the parcel's NF-e in the box; null when the supplier's ERP issues no note for it. */
export const invoiceStatus = sql<InvoiceStatus | null>`(
  select ${shipmentInvoices.status} from ${shipmentInvoices}
  where ${shipmentInvoices.shipmentId} = ${orderShipments.id}
    and ${shipmentInvoices.kind} in ('direct', 'on_behalf_shipment')
)`;

/** One of the parcel's NF-e stopped in the ERP and waits for the supplier. */
export const invoiceStopped = sql<boolean>`exists (
  select 1 from ${shipmentInvoices}
  where ${shipmentInvoices.shipmentId} = ${orderShipments.id}
    and ${shipmentInvoices.status} = 'attention'
)`;

/**
 * A queue parcel past its time, not released for shipping, waiting for the supplier's receiving
 * account or for the decision on the buyer's request to cancel, whose e-mail never arrived, whose
 * note stopped, or short in stock.
 */
export function problemFilter(now: Date): SQL | undefined {
  return and(
    inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
    or(
      overdueAt(now),
      orderBlocked,
      emailFailed,
      invoiceStopped,
      waitsForReceivingAccount,
      waitsForCancelDecision,
      parcelOutOfStock,
    ),
  );
}

/** Queue parcels whose note stopped, out of a sale still released: the home's count. */
export const stoppedInvoiceFilter = and(
  inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
  not(orderBlocked),
  invoiceStopped,
);

/**
 * Order number, tracking code, buyer, reseller store or any SKU of the parcel, anywhere in the
 * text: whatever the supplier has at hand when a reseller or a buyer asks about a parcel.
 */
export function searchFilter(query: string): SQL | undefined {
  if (query === "") {
    return undefined;
  }
  const pattern = containsPattern(query);
  return or(
    ilike(orders.externalOrderId, pattern),
    ilike(orderShipments.trackingCode, pattern),
    ilike(orders.buyerName, pattern),
    ilike(storeConnections.shopName, pattern),
    sql`exists (select 1 from jsonb_array_elements(${orderShipments.items}) as item where item->>'sku' ilike ${pattern})`,
  );
}

/**
 * The parcel's label would have to serve another supplier's parcel too, in the same order or in
 * another order of the same marketplace cart (`marketplace_pack_id`): one label cannot serve both.
 * Needs `orders` joined to the parcel.
 */
export const splitOrderSql = sql<boolean>`exists (
  select 1 from ${orderShipments} as other_parcel
  inner join ${orders} as other_order on other_order.id = other_parcel.order_id
  where other_parcel.id <> ${orderShipments.id}
    and (
      other_parcel.order_id = ${orderShipments.orderId}
      or (
        other_order.store_connection_id = ${orders.storeConnectionId}
        and other_order.marketplace_pack_id = ${orders.marketplacePackId}
        and other_parcel.supplier_id <> ${orderShipments.supplierId}
      )
    )
)`;

/** SQL twin of `supplierLabelState` (shared/domain/supplier-order-labels.ts). */
export function labelFilter(state: SupplierLabelState, now: Date): SQL | undefined {
  const hasLabel = and(
    inArray(orderShipments.status, [...LABEL_STATUSES]),
    or(
      and(
        inArray(storeConnections.marketplace, [...LABEL_MARKETPLACES]),
        not(splitOrderSql),
        eq(storeConnections.manual, false),
      ),
      isNotNull(resellerLabelFormatSql),
    ),
  );
  if (state === "printed") {
    return and(hasLabel, gt(orderShipments.labelPrintCount, 0));
  }
  const neverPrinted = and(hasLabel, eq(orderShipments.labelPrintCount, 0));
  if (state === "late") {
    return and(neverPrinted, overdueAt(now));
  }
  const inTime = and(neverPrinted, not(overdueAt(now)));
  if (state === "waiting") {
    return and(inTime, isNotNull(orderShipments.labelWaitingSince));
  }
  return and(inTime, isNull(orderShipments.labelWaitingSince));
}

/**
 * SQL twin of the "paid" badge (`supplierPaymentBadge`): an approved payment with its date. Any
 * other parcel, refunded or paid off the system included, counts as not paid here.
 */
const paidHere = sql<boolean>`exists (
  select 1 from ${shipmentPayments}
  where ${shipmentPayments.shipmentId} = ${orderShipments.id}
    and ${shipmentPayments.status} = 'approved'
    and ${shipmentPayments.paidAt} is not null
)`;

export function paymentFilter(payment: SupplierPaymentFilter): SQL {
  if (payment === "paid") {
    return paidHere;
  }
  return not(paidHere);
}

/**
 * The list filters besides the tab: search, sale date, channel, reseller, reseller store, label
 * and payment.
 */
export interface SupplierShipmentFilters {
  query: string;
  /** Inclusive start of the sale date. */
  orderedFrom?: Date | undefined;
  /** Exclusive end of the sale date. */
  orderedTo?: Date | undefined;
  channel?: Marketplace | undefined;
  /** The reseller's organization (tenant) id. */
  reseller?: string | undefined;
  /** The reseller's store connection. */
  store?: string | undefined;
  label?: SupplierLabelState | undefined;
  payment?: SupplierPaymentFilter | undefined;
}

/** All the list filters as one condition; a filter left out narrows nothing. */
export function shipmentFilters(filters: SupplierShipmentFilters, now: Date): SQL | undefined {
  return and(
    searchFilter(filters.query),
    filters.orderedFrom === undefined ? undefined : gte(orders.orderedAt, filters.orderedFrom),
    filters.orderedTo === undefined ? undefined : lt(orders.orderedAt, filters.orderedTo),
    filters.channel === undefined ? undefined : eq(storeConnections.marketplace, filters.channel),
    filters.reseller === undefined ? undefined : eq(orderShipments.tenantId, filters.reseller),
    filters.store === undefined ? undefined : eq(orders.storeConnectionId, filters.store),
    filters.label === undefined ? undefined : labelFilter(filters.label, now),
    filters.payment === undefined ? undefined : paymentFilter(filters.payment),
  );
}

export function supplierScope(supplierId: string): SQL | undefined {
  return and(eq(orderShipments.supplierId, supplierId), eq(suppliers.id, supplierId));
}
