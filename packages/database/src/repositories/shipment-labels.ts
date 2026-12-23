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
import { resellerLabelFormatSql } from "./shipment-label-files.ts";
import { preparationHold } from "./shipment-timing.ts";
import { parcelOutOfStock } from "./supplier-auto-accept.ts";

/** What the history says when the printed label moves the parcel on by itself. */
export const LABEL_PRINTED_READY_NOTE = "Etiqueta impressa: pronto para envio.";

/**
 * Moves the supplier's labeled parcel to "ready" if it is still eligible for preparation.
 */
async function moveLabeledParcelToReady(
  transaction: Transaction,
  orderId: string,
  shipmentId: string,
  now: Date,
) {
  const [parcel] = await transaction
    .select({ id: orderShipments.id })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(orderShipments.orderId, orderId),
        eq(orderShipments.id, shipmentId),
        inArray(orderShipments.status, ["accepted", "picking"]),
        notInArray(orders.status, [...BLOCKED_ORDER_STATUSES]),
        isNull(preparationHold),
        sql`not ${parcelOutOfStock}`,
      ),
    );
  if (parcel === undefined) {
    return;
  }
  await transaction
    .update(orderShipments)
    .set({ status: "ready", updatedAt: now })
    .where(eq(orderShipments.id, parcel.id));
  await transaction.insert(shipmentEvents).values({
    shipmentId: parcel.id,
    status: "ready",
    actor: SHIPMENT_ACTORS.sellbridge,
    note: LABEL_PRINTED_READY_NOTE,
  });
}

/** An order whose label was emitted, with the shipment id a marketplace's barcode carries. */
export interface PrintedLabelRecord {
  orderId: string;
  /** Left out for the reseller's own file: nothing in it is read. */
  marketplaceShipmentId?: string | undefined;
  /** The authorized parcel when the supplier prints its label. */
  supplierShipmentId?: string | undefined;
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
 * reads them), and a "not released yet" mark clears. Read back as `supplierLabelState`.
 * Printing as a supplier also advances the authorized parcel to "ready" when eligible.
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
    // Lock orders before shipment rows, in a consistent order for concurrent batches.
    await transaction
      .select({ id: orders.id })
      .from(orders)
      .where(
        inArray(
          orders.id,
          labels.map((label) => label.orderId),
        ),
      )
      .orderBy(orders.id)
      .for("update");
    // One order after the other: each one keeps its own marketplace shipment id.
    for (const label of labels) {
      await transaction
        .update(orderShipments)
        .set({
          labelPrintedAt: now,
          labelPrintCount: sql`${orderShipments.labelPrintCount} + 1`,
          labelWaitingSince: null,
          ...(label.marketplaceShipmentId === undefined
            ? {}
            : { marketplaceShipmentId: label.marketplaceShipmentId }),
          ...trackingCodeUpdate(label),
        })
        .where(
          and(
            eq(orderShipments.orderId, label.orderId),
            label.supplierShipmentId === undefined
              ? undefined
              : eq(orderShipments.id, label.supplierShipmentId),
          ),
        );
      if (label.supplierShipmentId !== undefined) {
        await moveLabeledParcelToReady(transaction, label.orderId, label.supplierShipmentId, now);
      }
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
      manualSale: storeConnections.manual,
      resellerLabelFormat: resellerLabelFormatSql,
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
