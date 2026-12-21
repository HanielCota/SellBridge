import { shipmentLateContent } from "@sellbridge/shared/notification-events";
import {
  lateSinceFor,
  shipmentDelay,
  type ShipmentDelay,
  type ShipmentTiming,
} from "@sellbridge/shared/shipment-delay";
import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orders, orderShipments, suppliers } from "../schema/index.ts";
import { clipText, notifyWorkspace } from "./notification-producers.ts";
import { shipmentTimingColumns } from "./shipment-timing.ts";

/**
 * A delay older than this was already news before the sweep existed (or while the worker was
 * down): only parcels that became late recently are worth an e-mail.
 */
const RECENT_DELAY_MILLISECONDS = 3 * 24 * 60 * 60 * 1000;

/** The delays a supplier answers for: its own accept and dispatch times. */
const SUPPLIER_DELAYS: ReadonlySet<ShipmentDelay> = new Set(["accept_overdue", "dispatch_overdue"]);

/** Same statuses `shipmentLateEvents` treats as able to be late. */
const OPEN_STATUSES: FulfillmentStatus[] = ["forwarded", "accepted", "picking", "ready", "shipped"];

interface LateParcelRow extends ShipmentTiming {
  shipmentId: string;
  tenantId: string;
  orderId: string;
  externalOrderId: string;
  supplierName: string;
  supplierOrganizationId: string | null;
  catalogKind: string;
}

/** Tells the reseller, and the supplier for its own missed time, about a parcel that just turned late. */
async function notifyLateParcel(
  database: Database,
  row: LateParcelRow,
  now: Date,
): Promise<number> {
  const delay = shipmentDelay(row, now);
  if (delay === null) {
    return 0;
  }
  const since = lateSinceFor(row, delay);
  if (since === null || now.getTime() - since.getTime() > RECENT_DELAY_MILLISECONDS) {
    return 0;
  }
  const dedupeKey = `shipment:${row.shipmentId}:late:${delay}`;
  const notice = {
    orderId: row.orderId,
    externalOrderId: row.externalOrderId,
    supplierName: clipText(row.supplierName, 80),
    delay,
  };
  const toReseller = await notifyWorkspace(database, {
    tenantId: row.tenantId,
    event: "shipment_late",
    dedupeKey,
    content: shipmentLateContent({ ...notice, recipient: "reseller" }),
  });
  // The reseller's own stock, and the carrier's delays, have no supplier to tell.
  if (
    row.catalogKind !== "supplier" ||
    row.supplierOrganizationId === null ||
    !SUPPLIER_DELAYS.has(delay)
  ) {
    return toReseller;
  }
  const toSupplier = await notifyWorkspace(database, {
    tenantId: row.supplierOrganizationId,
    event: "shipment_late",
    dedupeKey,
    content: shipmentLateContent({ ...notice, recipient: "supplier" }),
  });
  return toReseller + toSupplier;
}

/**
 * A delay has no moment of its own (time just passes the deadline), so a sweep finds parcels
 * that became late recently and notifies each delay once (`shipment:<id>:late:<delay>`).
 * Returns how many deliveries were new (each member, each channel).
 */
export async function queueLateShipmentNotices(
  database: Database,
  input: { now: Date; tenantId?: string | undefined },
): Promise<number> {
  const rows = await database
    .select({
      shipmentId: orderShipments.id,
      tenantId: orderShipments.tenantId,
      orderId: orders.id,
      externalOrderId: orders.externalOrderId,
      supplierName: suppliers.name,
      supplierOrganizationId: suppliers.organizationId,
      catalogKind: suppliers.catalogKind,
      ...shipmentTimingColumns,
    })
    .from(orderShipments)
    .innerJoin(
      orders,
      and(eq(orders.id, orderShipments.orderId), eq(orders.tenantId, orderShipments.tenantId)),
    )
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        input.tenantId === undefined ? undefined : eq(orderShipments.tenantId, input.tenantId),
        inArray(orderShipments.status, OPEN_STATUSES),
        inArray(orders.status, ["paid", "shipped"]),
      ),
    );
  let queued = 0;
  for (const row of rows) {
    queued += await notifyLateParcel(database, row, input.now);
  }
  return queued;
}
