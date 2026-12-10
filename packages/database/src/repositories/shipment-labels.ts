import { SHIPMENT_ACTORS } from "@sellbridge/shared/schemas";
import { BLOCKED_ORDER_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { Database, Transaction } from "../client.ts";
import {
  orders,
  orderShipments,
  shipmentEvents,
  storeConnections,
  suppliers,
} from "../schema/index.ts";
import { preparationHold } from "./shipment-timing.ts";

/** What the history says when the printed label moves the parcel on by itself. */
export const LABEL_PRINTED_READY_NOTE = "Etiqueta impressa: pronto para envio.";

/**
 * Moves the order's parcels still being prepared to "ready": the label is printed, so the parcel
 * only waits for the pickup. A held parcel, or one of a sale not released, stays where it is,
 * as `updateShipment` would refuse it.
 */
async function moveLabeledParcelsToReady(transaction: Transaction, orderId: string) {
  const parcels = await transaction
    .select({ id: orderShipments.id })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(orderShipments.orderId, orderId),
        inArray(orderShipments.status, ["accepted", "picking"]),
        notInArray(orders.status, [...BLOCKED_ORDER_STATUSES]),
        isNull(preparationHold),
      ),
    );
  if (parcels.length === 0) {
    return;
  }
  const ids = parcels.map((parcel) => parcel.id);
  await transaction
    .update(orderShipments)
    .set({ status: "ready", updatedAt: new Date() })
    .where(inArray(orderShipments.id, ids));
  await transaction.insert(shipmentEvents).values(
    ids.map((shipmentId) => ({
      shipmentId,
      status: "ready" as const,
      actor: SHIPMENT_ACTORS.sellbridge,
      note: LABEL_PRINTED_READY_NOTE,
    })),
  );
}

/** An order whose marketplace label was emitted, with the shipment id its barcode carries. */
export interface PrintedLabelRecord {
  orderId: string;
  marketplaceShipmentId: string;
  /** The tracking code printed on the label (Shopee's barcode), when the marketplace gave one. */
  trackingCode?: string | null | undefined;
}

/** The label's tracking code fills an empty one; a code already on the parcel stays. */
function trackingCodeUpdate(label: PrintedLabelRecord) {
  const code = label.trackingCode?.trim() ?? "";
  if (code === "") {
    return {};
  }
  return { trackingCode: sql`coalesce(${orderShipments.trackingCode}, ${code})` };
}

/**
 * Records that the marketplace label of these orders was emitted now: the count goes up, the
 * time, the marketplace's shipment id and the label's tracking code are kept (the barcode check
 * reads them), and a "not released yet" mark clears. Read back as `supplierLabelState`. Parcels
 * still being prepared move to "ready" (Pronto para envio) by themselves.
 */
export async function recordLabelsPrinted(
  database: Database,
  labels: readonly PrintedLabelRecord[],
  now: Date = new Date(),
): Promise<void> {
  if (labels.length === 0) {
    return;
  }
  await database.transaction(async (transaction) => {
    // One order after the other: each one keeps its own marketplace shipment id.
    for (const label of labels) {
      await transaction
        .update(orderShipments)
        .set({
          labelPrintedAt: now,
          labelPrintCount: sql`${orderShipments.labelPrintCount} + 1`,
          labelWaitingSince: null,
          marketplaceShipmentId: label.marketplaceShipmentId,
          ...trackingCodeUpdate(label),
        })
        .where(eq(orderShipments.orderId, label.orderId));
      await moveLabeledParcelsToReady(transaction, label.orderId);
    }
  });
}

/**
 * Records that the marketplace has not released these orders' labels yet. The first refusal's
 * time is kept, and a label already emitted stays "printed".
 */
export async function recordLabelsWaiting(
  database: Database,
  orderIds: readonly string[],
  now: Date = new Date(),
): Promise<void> {
  if (orderIds.length === 0) {
    return;
  }
  await database
    .update(orderShipments)
    .set({
      labelWaitingSince: sql`coalesce(${orderShipments.labelWaitingSince}, ${now.toISOString()}::timestamptz)`,
    })
    .where(
      and(inArray(orderShipments.orderId, [...orderIds]), eq(orderShipments.labelPrintCount, 0)),
    );
}

/** What a batch of labels needs to know of each selected parcel of the supplier. */
export async function supplierLabelShipments(
  database: Database,
  supplierId: string,
  shipmentIds: readonly string[],
) {
  if (shipmentIds.length === 0) {
    return [];
  }
  return database
    .select({
      id: orderShipments.id,
      orderId: orderShipments.orderId,
      tenantId: orderShipments.tenantId,
      status: orderShipments.status,
      orderStatus: orders.status,
      storeId: storeConnections.id,
      shopName: storeConnections.shopName,
      marketplace: storeConnections.marketplace,
      preparationHold,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(eq(orderShipments.supplierId, supplierId), inArray(orderShipments.id, [...shipmentIds])),
    );
}
