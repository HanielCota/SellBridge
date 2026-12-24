import type { FeeChannel } from "@sellbridge/shared/channel-fees";
import { saleCancelledContent } from "@sellbridge/shared/notification-events";
import { SUPPLIER_QUEUE_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { type OrderStatus, SHIPMENT_ACTORS } from "@sellbridge/shared/schemas";
import { and, eq, inArray } from "drizzle-orm";
import type { Transaction } from "../client.ts";
import { orderShipments, shipmentEvents, storeConnections, suppliers } from "../schema/index.ts";
import { dispatchedOrderStatus } from "./marketplace-order-parcel.ts";
import { notifyWorkspace } from "./notification-producers.ts";

/** Where the sale was cancelled, as the note reads it: "no Mercado Livre", "na Shopee". */
const CHANNEL_PLACES: Readonly<Record<FeeChannel, string>> = {
  mercado_livre: "no Mercado Livre",
  tiktok_shop: "no TikTok Shop",
  shopee: "na Shopee",
};

/** The channel as the subject of a sentence: "a Shopee", "o TikTok Shop". */
const CHANNEL_SUBJECTS: Readonly<Record<FeeChannel, string>> = {
  mercado_livre: "o Mercado Livre",
  tiktok_shop: "o TikTok Shop",
  shopee: "a Shopee",
};

function isFeeChannel(marketplace: string): marketplace is FeeChannel {
  return Object.hasOwn(CHANNEL_PLACES, marketplace);
}

/** Where the sale was cancelled, or null for a channel without a name for the supplier. */
export function channelPlaceOf(marketplace: string): string | null {
  return isFeeChannel(marketplace) ? CHANNEL_PLACES[marketplace] : null;
}

export function channelSubject(marketplace: string): string {
  return isFeeChannel(marketplace) ? CHANNEL_SUBJECTS[marketplace] : "a loja";
}

/** The history note the supplier and the reseller read on the cancelled parcel. */
export function saleCancelledNote(channelPlace: string | null, maybePosted = false): string {
  const where = channelPlace === null ? "" : ` ${channelPlace}`;
  if (maybePosted) {
    return `Venda cancelada${where} depois do envio. Se você ainda não postou, não envie o produto.`;
  }
  return `Venda cancelada${where}. Não envie o produto; se já separou, devolva ao estoque.`;
}

/** Tells the supplier's panel workspace, once per parcel; a directory supplier has none. */
async function noticeSupplier(
  transaction: Transaction,
  input: {
    shipmentId: string;
    supplierId: string;
    externalOrderId: string;
    channelPlace: string | null;
    maybePosted: boolean;
  },
): Promise<void> {
  const [supplier] = await transaction
    .select({ organizationId: suppliers.organizationId, catalogKind: suppliers.catalogKind })
    .from(suppliers)
    .where(eq(suppliers.id, input.supplierId));
  if (supplier?.organizationId == null || supplier.catalogKind !== "supplier") {
    return;
  }
  await notifyWorkspace(transaction, {
    tenantId: supplier.organizationId,
    event: "shipment_problem",
    dedupeKey: `shipment:${input.shipmentId}:sale_cancelled`,
    content: saleCancelledContent({
      externalOrderId: input.externalOrderId,
      channelPlace: input.channelPlace,
      maybePosted: input.maybePosted,
    }),
  });
}

async function channelPlaceOfStore(
  transaction: Transaction,
  storeConnectionId: string,
): Promise<string | null> {
  const [store] = await transaction
    .select({ marketplace: storeConnections.marketplace })
    .from(storeConnections)
    .where(eq(storeConnections.id, storeConnectionId));
  return store === undefined ? null : channelPlaceOf(store.marketplace);
}

/**
 * The marketplace cancelled the sale: every parcel still in a supplier's queue (not yet shipped)
 * is cancelled too, so it leaves the queue, its deadline stops and no penalty can come of it.
 * The cancellation is SellBridge's, not the reseller's, so a paid parcel follows the automatic
 * refund for cancelled parcels. A parcel already shipped is left to its tracking: it comes back
 * as a return. On an order split between suppliers that the marketplace already reported as sent,
 * any of the parcels may be the one that left: the texts say so, and the money waits for the team
 * (`cancelledMaybePosted`). Runs inside the order's transaction; a repeated notice finds nothing to cancel.
 *
 * A sale typed by hand is cancelled by the reseller instead: the history credits the reseller, so
 * the money of a parcel the supplier had accepted waits for the team, as in "Cancelar envio".
 */
export async function cancelQueuedParcelsOfCancelledSale(
  transaction: Transaction,
  order: {
    id: string;
    tenantId: string;
    storeConnectionId: string;
    externalOrderId: string;
    /** Where the order was before the cancellation. */
    status: OrderStatus;
  },
  cancelledBy: "marketplace" | "reseller" = "marketplace",
): Promise<number> {
  const parcels = await transaction
    .select({ id: orderShipments.id, supplierId: orderShipments.supplierId })
    .from(orderShipments)
    .where(
      and(
        eq(orderShipments.orderId, order.id),
        eq(orderShipments.tenantId, order.tenantId),
        inArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
      ),
    )
    .for("update");
  if (parcels.length === 0) {
    return 0;
  }
  const byReseller = cancelledBy === "reseller";
  const cancelledWhere = byReseller
    ? "pelo revendedor"
    : await channelPlaceOfStore(transaction, order.storeConnectionId);
  const maybePosted = dispatchedOrderStatus(order.status) !== null;
  const now = new Date();
  for (const parcel of parcels) {
    await transaction
      .update(orderShipments)
      .set({ status: "cancelled", updatedAt: now })
      .where(eq(orderShipments.id, parcel.id));
    await transaction.insert(shipmentEvents).values({
      shipmentId: parcel.id,
      status: "cancelled",
      actor: byReseller ? SHIPMENT_ACTORS.reseller : SHIPMENT_ACTORS.sellbridge,
      note: saleCancelledNote(cancelledWhere, maybePosted),
    });
    await noticeSupplier(transaction, {
      shipmentId: parcel.id,
      supplierId: parcel.supplierId,
      externalOrderId: order.externalOrderId,
      channelPlace: cancelledWhere,
      maybePosted,
    });
  }
  return parcels.length;
}
