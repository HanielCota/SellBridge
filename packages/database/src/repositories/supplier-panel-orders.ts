import type { PreparationHold } from "@sellbridge/shared/receiving-rules";
import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import {
  hasPrintableLabel,
  type LabelSource,
  supplierLabelState,
} from "@sellbridge/shared/supplier-order-labels";
import { describeQueueEntry } from "@sellbridge/shared/supplier-panel-orders";
import type { SupplierOrderSort } from "@sellbridge/shared/supplier-panel-orders-schema";
import {
  isQueueTab,
  SUPPLIER_ORDER_TABS,
  SUPPLIER_TAB_STATUSES,
  supplierOrderProblems,
  type SupplierOrderTab,
} from "@sellbridge/shared/supplier-panel-orders-tabs";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  organization,
  orderItems,
  orders,
  orderShipments,
  storeConnections,
  suppliers,
  supplierProducts,
} from "../schema/index.ts";
import {
  effectiveDispatchDeadlineAt,
  preparationHold,
  supplierTimingColumns,
} from "./shipment-timing.ts";
import {
  emailFailed,
  invoiceStatus,
  labelFilter,
  overdueAt,
  problemFilter,
  queueDueAt,
  shipmentFilters,
  splitOrderSql,
  stoppedInvoiceFilter,
  supplierScope,
  type SupplierShipmentFilters,
} from "./supplier-panel-orders-sql.ts";
import { resellerLabelFormatSql } from "./shipment-label-files.ts";
import { hasUnreadStoreMessage } from "./supplier-order-messages.ts";
import { parcelMarkedOutOfStock, parcelOutOfStock } from "./supplier-auto-accept.ts";

export const SUPPLIER_ORDERS_PAGE_SIZE = 25;

export interface SupplierShipmentsQuery extends SupplierShipmentFilters {
  supplierId: string;
  tab: SupplierOrderTab;
  page: number;
  /** Queue tabs only; history tabs always show the latest change first. */
  sort?: SupplierOrderSort | undefined;
}

function tabFilter(tab: SupplierOrderTab, now: Date): SQL | undefined {
  if (tab === "problem") {
    return problemFilter(now);
  }
  return inArray(orderShipments.status, [...SUPPLIER_TAB_STATUSES[tab]]);
}

/**
 * What the supplier sees of a parcel in the list: the order number, the reseller's store, the
 * buyer's name, the items, where it goes (city and state only), its timing and its label. No
 * street, no buyer contact, no reseller price: the full address shows only in the parcel's
 * panel, as on the supplier link. The store and buyer names show so the supplier can find a
 * parcel when either one asks about it (the buyer's name is printed on the label anyway).
 */
const rowColumns = {
  id: orderShipments.id,
  orderId: orderShipments.orderId,
  status: orderShipments.status,
  externalOrderId: orders.externalOrderId,
  orderStatus: orders.status,
  marketplace: storeConnections.marketplace,
  shopName: storeConnections.shopName,
  resellerName: organization.name,
  buyerName: orders.buyerName,
  items: orderShipments.items,
  destinationCity: sql<string>`${orderShipments.address}->>'city'`,
  destinationState: sql<string>`${orderShipments.address}->>'state'`,
  carrier: orderShipments.carrier,
  trackingCode: orderShipments.trackingCode,
  marketplaceLogisticType: orderShipments.marketplaceLogisticType,
  dispatchDeadlineAt: effectiveDispatchDeadlineAt,
  estimatedDeliveryAt: orderShipments.estimatedDeliveryAt,
  updatedAt: orderShipments.updatedAt,
  labelPrintedAt: orderShipments.labelPrintedAt,
  labelPrintCount: orderShipments.labelPrintCount,
  labelWaitingSince: orderShipments.labelWaitingSince,
  splitOrder: splitOrderSql,
  manualSale: storeConnections.manual,
  resellerLabelFormat: resellerLabelFormatSql,
  hasUnreadStoreMessage,
  emailFailed,
  invoiceStatus,
  preparationHold,
  outOfStock: parcelOutOfStock,
  /** The supplier's own "Sem estoque" mark, which its "O item chegou" clears. */
  markedOutOfStock: parcelMarkedOutOfStock,
  ...supplierTimingColumns,
};

function shipmentsFrom(database: Database) {
  return database
    .select(rowColumns)
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(organization, eq(organization.id, orderShipments.tenantId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId));
}

function orderFor(tab: SupplierOrderTab, sort: SupplierOrderSort = "deadline") {
  if (isQueueTab(tab) && sort === "recent") {
    return [desc(orders.orderedAt), asc(orderShipments.id)];
  }
  if (isQueueTab(tab)) {
    return [
      sql`${queueDueAt} asc nulls last`,
      sql`${supplierTimingColumns.forwardedAt} asc nulls last`,
      asc(orderShipments.id),
    ];
  }
  return [desc(orderShipments.updatedAt), asc(orderShipments.id)];
}

type ShipmentRow = Awaited<ReturnType<ReturnType<typeof shipmentsFrom>["where"]>>[number];

/** A label the supplier prints here for this parcel and nobody printed yet. */
function labelToPrint(row: LabelSource & { labelPrintCount: number }) {
  return hasPrintableLabel(row) && row.labelPrintCount === 0;
}

/** The row with its deadline-first reading and its problems, both from the shared domain. */
function presentRow(row: ShipmentRow, now: Date, photos: ReadonlyMap<string, string>) {
  const entry = describeQueueEntry(row, now, { ...row, labelToPrint: labelToPrint(row) });
  const problems = supplierOrderProblems({
    overdue: entry.urgency === "overdue",
    emailFailed: row.emailFailed,
    orderStatus: row.orderStatus,
    parcelStatus: row.status,
    invoiceStopped: row.invoiceStatus === "attention",
    preparationHold: row.preparationHold,
    outOfStock: row.outOfStock,
  });
  const items = row.items.map(({ orderItemId, title, sku, quantity }) => ({
    title,
    sku,
    quantity,
    imageUrl: photos.get(orderItemId) ?? null,
  }));
  const labelState = supplierLabelState({ ...row, overdue: entry.urgency === "overdue" });
  return { ...row, items, ...entry, problems, labelState };
}
/** The first photo of each item's product, by order item id, so the packer can pick by sight. */
export async function itemPhotos(
  database: Database,
  rows: readonly { items: readonly { orderItemId: string }[] }[],
) {
  const orderItemIds = rows.flatMap((row) => row.items.map((item) => item.orderItemId));
  if (orderItemIds.length === 0) {
    return new Map<string, string>();
  }
  const found = await database
    .select({ id: orderItems.id, imageUrls: supplierProducts.imageUrls })
    .from(orderItems)
    .innerJoin(supplierProducts, eq(supplierProducts.id, orderItems.supplierProductId))
    .where(inArray(orderItems.id, orderItemIds));
  const photos = new Map<string, string>();
  for (const { id, imageUrls } of found) {
    const first = imageUrls[0];
    if (first !== undefined) {
      photos.set(id, first);
    }
  }
  return photos;
}

export type SupplierShipmentRow = ReturnType<typeof presentRow>;

async function countMatching(database: Database, filter: SQL | undefined) {
  const [row] = await database
    .select({ total: sql<number>`count(*)::int` })
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(filter);
  return row?.total ?? 0;
}

/**
 * One page of the supplier's parcels across every reseller it serves: queue tabs most urgent
 * first, history tabs latest change first. A page past the end shows the last one instead.
 */
export async function listSupplierShipments(
  database: Database,
  input: SupplierShipmentsQuery,
  now: Date = new Date(),
) {
  const filter = and(
    supplierScope(input.supplierId),
    tabFilter(input.tab, now),
    shipmentFilters(input, now),
  );
  const total = await countMatching(database, filter);
  const totalPages = Math.ceil(total / SUPPLIER_ORDERS_PAGE_SIZE);
  const page = Math.min(input.page, Math.max(1, totalPages));
  const rows = await shipmentsFrom(database)
    .where(filter)
    .orderBy(...orderFor(input.tab, input.sort))
    .limit(SUPPLIER_ORDERS_PAGE_SIZE)
    .offset((page - 1) * SUPPLIER_ORDERS_PAGE_SIZE);
  const photos = await itemPhotos(database, rows);
  return {
    items: rows.map((row) => presentRow(row, now, photos)),
    page,
    total,
    totalPages,
  };
}

/** Fetch each home group independently so a full page of one cannot hide the other. */
export async function listSupplierHomeShipments(
  database: Database,
  supplierId: string,
  limit: number,
  now: Date = new Date(),
): Promise<SupplierShipmentRow[]> {
  const groups: FulfillmentStatus[][] = [["forwarded"], ["accepted", "picking", "ready"]];
  const rows = await Promise.all(
    groups.map((statuses) =>
      shipmentsFrom(database)
        .where(and(supplierScope(supplierId), inArray(orderShipments.status, statuses)))
        .orderBy(...orderFor("todo"))
        .limit(limit),
    ),
  );
  const photos = await itemPhotos(database, rows.flat());
  return rows.flatMap((group) => group.map((row) => presentRow(row, now, photos)));
}

function countColumn(filter: SQL | undefined) {
  return sql<number>`(count(*) filter (where ${filter ?? sql`true`}))::int`;
}

/** How many parcels each tab holds, with the same filters applied, in one read. */
export async function countSupplierShipmentsByTab(
  database: Database,
  input: SupplierShipmentFilters & { supplierId: string },
  now: Date = new Date(),
): Promise<Record<SupplierOrderTab, number>> {
  const columns = Object.fromEntries(
    SUPPLIER_ORDER_TABS.map((tab) => [tab, countColumn(tabFilter(tab, now))]),
  );
  const [row] = await database
    .select(columns)
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(and(supplierScope(input.supplierId), shipmentFilters(input, now)));
  return tabCounts(row);
}

/** What waits for the supplier right now, whatever the period on screen. */
export interface SupplierOperationNow {
  /** Parcels of the "A fazer" tab: waiting for the accept, the separation or the dispatch. */
  waiting: number;
  /** Among them, the ones past their accept or dispatch time. */
  late: number;
  /** Mercado Livre labels released and never printed, still within the dispatch time. */
  labelsToPrint: number;
  /** Labels never printed once the dispatch time is over. */
  labelsLate: number;
}

/** The counts of `SupplierOperationNow`, with the same rules as the Pedidos tabs, in one read. */
export async function countSupplierOperationNow(
  database: Database,
  supplierId: string,
  now: Date = new Date(),
): Promise<SupplierOperationNow> {
  const [row] = await database
    .select({
      waiting: countColumn(tabFilter("todo", now)),
      late: countColumn(overdueAt(now)),
      labelsToPrint: countColumn(labelFilter("pending", now)),
      labelsLate: countColumn(labelFilter("late", now)),
    })
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(supplierScope(supplierId));
  return {
    waiting: row?.waiting ?? 0,
    late: row?.late ?? 0,
    labelsToPrint: row?.labelsToPrint ?? 0,
    labelsLate: row?.labelsLate ?? 0,
  };
}

/**
 * Parcels the supplier can accept now: forwarded and not waiting for the reseller's payment or
 * the receiving account, which the "Para aceitar" counts leave out.
 */
export async function countSupplierParcelsToAccept(
  database: Database,
  supplierId: string,
): Promise<number> {
  const [row] = await database
    .select({
      total: countColumn(
        and(eq(orderShipments.status, "forwarded"), sql`${preparationHold} is null`),
      ),
    })
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(supplierScope(supplierId));
  return row?.total ?? 0;
}

/** Parcels still in the queue whose NF-e stopped and waits for the supplier. */
export async function countSupplierStoppedInvoices(
  database: Database,
  supplierId: string,
): Promise<number> {
  const [row] = await database
    .select({ total: countColumn(stoppedInvoiceFilter) })
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .where(supplierScope(supplierId));
  return row?.total ?? 0;
}

function tabCounts(row: Record<string, number> | undefined): Record<SupplierOrderTab, number> {
  const read = (tab: SupplierOrderTab) => row?.[tab] ?? 0;
  return {
    todo: read("todo"),
    forwarded: read("forwarded"),
    accepted: read("accepted"),
    picking: read("picking"),
    ready: read("ready"),
    problem: read("problem"),
    shipped: read("shipped"),
    closed: read("closed"),
  };
}

/** Ids among `shipmentIds` that belong to the supplier, with their status, order and hold. */
export async function supplierOwnedShipments(
  database: Database,
  supplierId: string,
  shipmentIds: readonly string[],
): Promise<
  {
    id: string;
    status: FulfillmentStatus;
    orderStatus: string;
    preparationHold: PreparationHold | null;
  }[]
> {
  if (shipmentIds.length === 0) {
    return [];
  }
  return database
    .select({
      id: orderShipments.id,
      status: orderShipments.status,
      orderStatus: orders.status,
      preparationHold,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(eq(orderShipments.supplierId, supplierId), inArray(orderShipments.id, [...shipmentIds])),
    );
}

/**
 * The reseller stores this supplier has parcels from, for the store filter, by name. Each names
 * its reseller, so picking a reseller narrows the store choice to its own stores.
 */
export async function listSupplierResellerStores(
  database: Database,
  supplierId: string,
): Promise<{ id: string; name: string; resellerId: string }[]> {
  return database
    .selectDistinct({
      id: storeConnections.id,
      name: storeConnections.shopName,
      resellerId: storeConnections.tenantId,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(eq(orderShipments.supplierId, supplierId))
    .orderBy(asc(storeConnections.shopName), asc(storeConnections.id));
}

/** The resellers this supplier has parcels from, for the reseller filter, by name. */
export async function listSupplierResellers(
  database: Database,
  supplierId: string,
): Promise<{ id: string; name: string }[]> {
  return database
    .selectDistinct({ id: organization.id, name: organization.name })
    .from(orderShipments)
    .innerJoin(organization, eq(organization.id, orderShipments.tenantId))
    .where(eq(orderShipments.supplierId, supplierId))
    .orderBy(asc(organization.name), asc(organization.id));
}
