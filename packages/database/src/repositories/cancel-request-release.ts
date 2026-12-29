import { supplierCancelRefusedContent } from "@sellbridge/shared/notification-events";
import { isSupplierQueueStatus } from "@sellbridge/shared/supplier-panel-orders";
import { and, eq, ne, sql } from "drizzle-orm";
import type { Transaction } from "../client.ts";
import { orderShipments, suppliers } from "../schema/index.ts";
import { notifyWorkspace } from "./notification-producers.ts";
import { firstShippedAt, receivingHold, supplierClockStartedAt } from "./shipment-timing.ts";

const SECOND_IN_MS = 1000;

/** A buyer's request to cancel that is no longer open. */
export interface EndedCancelRequest {
  readonly order: { id: string; externalOrderId: string };
  readonly requestedAt: Date;
  readonly now: Date;
  /** The sale is still to be posted: neither cancelled nor on its way back. */
  readonly saleGoesOn: boolean;
}

/** The step the accept waits for was behind the supplier when the buyer asked. */
function acceptedBefore(requestedAt: Date) {
  return sql<boolean>`exists (
    select 1 from shipment_events accepted
    where accepted.shipment_id = ${orderShipments.id}
      and accepted.status in ('accepted', 'picking', 'ready')
      and accepted.created_at <= ${requestedAt.toISOString()}::timestamptz
      and accepted.created_at >= ${supplierClockStartedAt}
  )`;
}

async function parcelsOf(transaction: Transaction, ended: EndedCancelRequest) {
  return transaction
    .select({
      id: orderShipments.id,
      status: orderShipments.status,
      catalogKind: suppliers.catalogKind,
      organizationId: suppliers.organizationId,
      clockStartedAt: supplierClockStartedAt,
      shippedAt: firstShippedAt,
      accepted: acceptedBefore(ended.requestedAt),
      otherHold: receivingHold,
    })
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(and(eq(orderShipments.orderId, ended.order.id), ne(orderShipments.status, "cancelled")));
}

type HeldParcel = Awaited<ReturnType<typeof parcelsOf>>[number];

/** The part of the request that ran on the supplier's own time, up to the posting. */
function heldSeconds(parcel: HeldParcel, ended: EndedCancelRequest): number {
  if (parcel.clockStartedAt === null) {
    return 0;
  }
  const from = Math.max(ended.requestedAt.getTime(), parcel.clockStartedAt.getTime());
  const until = Math.min(ended.now.getTime(), parcel.shippedAt?.getTime() ?? Infinity);
  return Math.max(0, Math.ceil((until - from) / SECOND_IN_MS));
}

/**
 * Gives the suppliers back the time they were told not to post, and tells the ones still holding
 * a parcel of a sale that goes on that they may post it. The reseller's own stock is released the
 * same way and shows in its bell. Called once, by whoever clears the
 * request, in the same transaction.
 */
export async function releaseHeldParcels(
  transaction: Transaction,
  ended: EndedCancelRequest,
): Promise<void> {
  const parcels = await parcelsOf(transaction, ended);
  // Sequential on purpose: one connection holds the transaction.
  for (const parcel of parcels) {
    const held = heldSeconds(parcel, ended);
    const mayPost =
      ended.saleGoesOn && parcel.otherHold === null && isSupplierQueueStatus(parcel.status);
    await transaction
      .update(orderShipments)
      .set({
        dispatchHeldSeconds: sql`${orderShipments.dispatchHeldSeconds} + ${held}`,
        acceptHeldSeconds: sql`${orderShipments.acceptHeldSeconds} + ${parcel.accepted ? 0 : held}`,
        ...(mayPost ? { postingReleasedAt: ended.now } : {}),
      })
      .where(eq(orderShipments.id, parcel.id));
    if (mayPost && parcel.catalogKind === "supplier" && parcel.organizationId !== null) {
      await notifyWorkspace(transaction, {
        tenantId: parcel.organizationId,
        event: "shipment_problem",
        dedupeKey: `shipment:${parcel.id}:cancel_refused:${ended.now.toISOString()}`,
        content: supplierCancelRefusedContent(ended.order.externalOrderId),
      });
    }
  }
}
