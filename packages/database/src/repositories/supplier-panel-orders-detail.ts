import { notFoundError } from "@sellbridge/shared/errors";
import { SETTLED_FULFILLMENT_STATUSES } from "@sellbridge/shared/schemas";
import { supplierLabelState } from "@sellbridge/shared/supplier-order-labels";
import { describeQueueEntry } from "@sellbridge/shared/supplier-panel-orders";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  orderItems,
  orders,
  orderShipments,
  shipmentEvents,
  storeConnections,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import { findSupplierShipmentInvoice } from "./shipment-invoices.ts";
import { findResellerNoteState } from "./shipment-on-behalf-invoices.ts";
import {
  effectiveDispatchDeadlineAt,
  preparationHold,
  supplierDeadlines,
  supplierTimingColumns,
} from "./shipment-timing.ts";
import { resellerLabelFormatSql, resellerLabelReplacedAtSql } from "./shipment-label-files.ts";
import { splitOrderSql } from "./supplier-panel-orders-sql.ts";

/** Each parcel item's first product photo (null without one) and whether its stock follows Bling. */
async function itemProducts(
  database: Database,
  orderId: string,
  items: readonly { orderItemId: string }[],
): Promise<Record<string, { imageUrl: string | null; followsErp: boolean }>> {
  if (items.length === 0) {
    return {};
  }
  const rows = await database
    .select({
      orderItemId: orderItems.id,
      imageUrls: supplierProducts.imageUrls,
      erpProductId: supplierProducts.erpProductId,
    })
    .from(orderItems)
    .innerJoin(supplierProducts, eq(supplierProducts.id, orderItems.supplierProductId))
    .where(
      and(
        eq(orderItems.orderId, orderId),
        inArray(
          orderItems.id,
          items.map((item) => item.orderItemId),
        ),
      ),
    );
  return Object.fromEntries(
    rows.map((row) => [
      row.orderItemId,
      { imageUrl: row.imageUrls[0] ?? null, followsErp: row.erpProductId !== null },
    ]),
  );
}

/** What the supplier receives for the parcel: each item's cost times its quantity, in cents. */
async function receivableCents(
  database: Database,
  orderId: string,
  items: readonly { orderItemId: string; quantity: number }[],
): Promise<number> {
  if (items.length === 0) {
    return 0;
  }
  const costs = await database
    .select({ id: orderItems.id, unitCostCents: orderItems.unitCostCents })
    .from(orderItems)
    .where(
      and(
        eq(orderItems.orderId, orderId),
        inArray(
          orderItems.id,
          items.map((item) => item.orderItemId),
        ),
      ),
    );
  const costById = new Map(costs.map((cost) => [cost.id, cost.unitCostCents]));
  return items.reduce(
    (total, item) => total + (costById.get(item.orderItemId) ?? 0) * item.quantity,
    0,
  );
}

/** The parcel's row with its order, store and supplier; another supplier's is "not found". */
async function panelShipmentRow(
  database: Database,
  input: { supplierId: string; shipmentId: string },
) {
  const [row] = await database
    .select({
      shipment: orderShipments,
      externalOrderId: orders.externalOrderId,
      orderStatus: orders.status,
      marketplace: storeConnections.marketplace,
      shopName: storeConnections.shopName,
      buyerName: orders.buyerName,
      supplierName: suppliers.name,
      splitOrder: splitOrderSql,
      manualSale: storeConnections.manual,
      resellerLabelFormat: resellerLabelFormatSql,
      resellerLabelReplacedAt: resellerLabelReplacedAtSql,
      preparationHold,
      /** The stored marketplace date, or the posting day of the admin cutoff rule. */
      dispatchDeadlineAt: effectiveDispatchDeadlineAt,
      ...supplierTimingColumns,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(eq(orderShipments.id, input.shipmentId), eq(orderShipments.supplierId, input.supplierId)),
    );
  if (row === undefined) {
    throw notFoundError(`Pedido ${input.shipmentId} não encontrado. Atualize a lista.`);
  }
  return row;
}

/**
 * One of the supplier's parcels for the shipment panel: what the supplier link
 * (`getSupplierShipment`) shows, plus the reseller's store, the buyer's name, what the supplier
 * receives, the label records and the NF-e. No link token, no tenant, no buyer contact, and no buyer
 * address once the parcel is settled or the sale was cancelled or returned. Another supplier's
 * parcel is "not found".
 */
export async function getSupplierPanelShipment(
  database: Database,
  input: { supplierId: string; shipmentId: string },
  now: Date = new Date(),
) {
  const row = await panelShipmentRow(database, input);
  const {
    supplierTokenHash: _hash,
    supplierTokenExpiresAt: _expiry,
    buyerTokenHash: _buyerHash,
    tenantId: _tenant,
    ...storedShipment
  } = row.shipment;
  const shipment = { ...storedShipment, dispatchDeadlineAt: row.dispatchDeadlineAt };
  const [events, receivable, invoice, saleInvoice, resellerNote, products] = await Promise.all([
    database
      .select()
      .from(shipmentEvents)
      .where(eq(shipmentEvents.shipmentId, shipment.id))
      .orderBy(asc(shipmentEvents.createdAt), asc(shipmentEvents.id)),
    receivableCents(database, shipment.orderId, shipment.items),
    findSupplierShipmentInvoice(database, input),
    findSupplierShipmentInvoice(database, input, "sale"),
    findResellerNoteState(database, input.shipmentId),
    itemProducts(database, shipment.orderId, shipment.items),
  ]);
  const entry = describeQueueEntry({ ...shipment, ...row }, now, row);
  const over =
    SETTLED_FULFILLMENT_STATUSES.includes(shipment.status) ||
    ["cancelled", "returned"].includes(row.orderStatus);
  return {
    ...shipment,
    address: over ? null : shipment.address,
    externalOrderId: row.externalOrderId,
    orderStatus: row.orderStatus,
    preparationHold: row.preparationHold,
    marketplace: row.marketplace,
    shopName: row.shopName,
    buyerName: row.buyerName,
    receivableCents: receivable,
    labelState: supplierLabelState({ ...shipment, ...row, overdue: entry.urgency === "overdue" }),
    /** The order has another supplier's parcel: Mercado Livre's single label cannot serve it. */
    splitOrder: row.splitOrder,
    /** The reseller typed the sale in: no connected store holds its label. */
    manualSale: row.manualSale,
    /** The label file the reseller sent for that sale; null while there is none. */
    resellerLabelFormat: row.resellerLabelFormat,
    resellerLabelReplacedAt: row.resellerLabelReplacedAt,
    supplierName: row.supplierName,
    ...supplierDeadlines(shipment, row),
    events,
    /** The parcel's NF-e in the box (direct, or the remessa); null while there is none. */
    invoice,
    /** In venda à ordem, the supplier's sale to the reseller; null while there is none. */
    saleInvoice,
    /** Null for a parcel of the direct note; else whether the reseller's sale note was found. */
    resellerNote,
    /** Each item's product photo and Bling link by order item id, for the "Sem estoque" choice. */
    itemProducts: products,
  };
}

/**
 * What marking a parcel as shipped from its marketplace label needs: the order and its account
 * to read the marketplace, and what the parcel already holds. Null when the supplier has no such
 * parcel.
 */
export async function findSupplierDispatchParcel(
  database: Database,
  input: { supplierId: string; shipmentId: string },
) {
  const [row] = await database
    .select({
      tenantId: orderShipments.tenantId,
      orderId: orderShipments.orderId,
      status: orderShipments.status,
      carrier: orderShipments.carrier,
      trackingCode: orderShipments.trackingCode,
      marketplace: storeConnections.marketplace,
      splitOrder: splitOrderSql,
      manualSale: storeConnections.manual,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(
      and(eq(orderShipments.id, input.shipmentId), eq(orderShipments.supplierId, input.supplierId)),
    );
  return row ?? null;
}
