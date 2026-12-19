import { saleUndoneContent, shipmentProblemContent } from "@sellbridge/shared/notification-events";
import { COMING_BACK_PARCEL_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { and, eq, inArray } from "drizzle-orm";
import type { DatabaseExecutor } from "../client.ts";
import { orders, orderShipments, suppliers } from "../schema/index.ts";
import { supplierTabFor } from "./marketplace-claims.ts";
import { NEWS_WINDOW_MILLISECONDS, notifyWorkspace } from "./notification-producers.ts";

/**
 * The carrier could not deliver a parcel, or it came back: the reseller (who answers the buyer)
 * and the supplier (who gets it back) both hear it. Keyed by parcel and problem, so a reading
 * seen twice never queues it twice. Runs inside the caller's transaction.
 */
export async function queueShipmentProblemNotices(
  database: DatabaseExecutor,
  input: {
    shipmentId: string;
    tenantId: string;
    supplierId: string;
    orderId: string;
    externalOrderId: string;
    problem: "not_delivered" | "returned";
  },
): Promise<void> {
  const dedupeKey = `shipment:${input.shipmentId}:problem:${input.problem}`;
  const notice = {
    orderId: input.orderId,
    externalOrderId: input.externalOrderId,
    problem: input.problem,
  };
  await notifyWorkspace(database, {
    tenantId: input.tenantId,
    event: "shipment_problem",
    dedupeKey,
    content: shipmentProblemContent({ ...notice, recipient: "reseller" }),
  });
  const [supplier] = await database
    .select({ organizationId: suppliers.organizationId, catalogKind: suppliers.catalogKind })
    .from(suppliers)
    .where(eq(suppliers.id, input.supplierId));
  // The reseller's own stock has no supplier to tell.
  if (
    supplier === undefined ||
    supplier.organizationId === null ||
    supplier.catalogKind !== "supplier"
  ) {
    return;
  }
  await notifyWorkspace(database, {
    tenantId: supplier.organizationId,
    event: "shipment_problem",
    dedupeKey,
    content: shipmentProblemContent({ ...notice, recipient: "supplier" }),
  });
}

const UNDONE_SALE_STATUSES = ["returned", "cancelled"] as const;

/**
 * The sale was returned or cancelled after a parcel left the supplier: the reseller hears the
 * sale was undone, and each supplier whose parcel left hears that the product comes back. A parcel
 * the carrier already reports as returned had its own notice. Old history the sync imports is not
 * news. Keyed by order or parcel and status, so a repeated reading never queues it twice.
 */
export async function queueSaleUndoneNotices(
  database: DatabaseExecutor,
  change: { tenantId: string; orderId: string; status: string; at: Date; now: Date },
): Promise<void> {
  const status = UNDONE_SALE_STATUSES.find((undone) => undone === change.status);
  if (status === undefined) {
    return;
  }
  if (change.now.getTime() - change.at.getTime() > NEWS_WINDOW_MILLISECONDS) {
    return;
  }
  const parcels = await database
    .select({
      shipmentId: orderShipments.id,
      externalOrderId: orders.externalOrderId,
      supplierOrganizationId: suppliers.organizationId,
      catalogKind: suppliers.catalogKind,
      parcelStatus: orderShipments.status,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(orderShipments.orderId, change.orderId),
        eq(orderShipments.tenantId, change.tenantId),
        inArray(orderShipments.status, [...COMING_BACK_PARCEL_STATUSES[status]]),
      ),
    );
  const first = parcels[0];
  if (first === undefined) {
    return;
  }
  const notice = { orderId: change.orderId, externalOrderId: first.externalOrderId, undo: status };
  await notifyWorkspace(database, {
    tenantId: change.tenantId,
    event: "shipment_problem",
    dedupeKey: `order:${change.orderId}:undone:${status}`,
    content: saleUndoneContent({ ...notice, recipient: "reseller" }),
  });
  for (const parcel of parcels) {
    // The reseller's own stock has no supplier to tell.
    if (parcel.supplierOrganizationId === null || parcel.catalogKind !== "supplier") {
      continue;
    }
    await notifyWorkspace(database, {
      tenantId: parcel.supplierOrganizationId,
      event: "shipment_problem",
      dedupeKey: `shipment:${parcel.shipmentId}:undone:${status}`,
      content: saleUndoneContent({
        ...notice,
        recipient: "supplier",
        supplierTab: supplierTabFor(parcel.parcelStatus),
      }),
    });
  }
}
