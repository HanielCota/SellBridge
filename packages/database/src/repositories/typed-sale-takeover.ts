import { typedSaleDiffersContent } from "@sellbridge/shared/notification-events";
import { SHIPMENT_ACTORS } from "@sellbridge/shared/schemas";
import { asc, eq } from "drizzle-orm";
import type { Transaction } from "../client.ts";
import { orderItems, orders, orderShipments, shipmentEvents } from "../schema/index.ts";
import { clipText, notifyWorkspace } from "./notification-producers.ts";
import { findOrderBySaleNumber, type SaleNumber } from "./order-number.ts";
import { channelSubject } from "./sale-cancellation.ts";
import { applyStockMoves } from "./stock-reservations.ts";
import { compareSaleItems, type SyncedItem, type TypedItem } from "./typed-sale-items.ts";

/** The sale as the connected store brought it, its items already matched to the catalog. */
export interface SyncedSale extends SaleNumber {
  readonly storeConnectionId: string;
  readonly orderedAt: Date;
  readonly cancelled: boolean;
  readonly items: readonly SyncedItem[];
}

export interface TakenOverSale {
  readonly orderId: string;
  /** The typed products were removed: the caller records the store's ones in their place. */
  readonly itemsRemoved: boolean;
}

type Parcel = Pick<typeof orderShipments.$inferSelect, "id" | "status">;

/** The typed order of this sale, locked; undefined when there is none still standing. */
async function lockTypedOrder(transaction: Transaction, sale: SaleNumber) {
  const known = await findOrderBySaleNumber(transaction, sale);
  if (known === undefined || !known.typedByHand) {
    return undefined;
  }
  const [order] = await transaction
    .select({ id: orders.id, status: orders.status })
    .from(orders)
    .where(eq(orders.id, known.id))
    .for("update");
  return order?.status === "cancelled" ? undefined : order;
}

async function typedItemsOf(transaction: Transaction, orderId: string): Promise<TypedItem[]> {
  return transaction
    .select({
      id: orderItems.id,
      supplierProductId: orderItems.supplierProductId,
      title: orderItems.title,
      quantity: orderItems.quantity,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.id));
}

/** Ties the kept items to the ads that sold them, with the price the buyer really paid. */
async function linkItems(
  transaction: Transaction,
  pairs: readonly { typed: TypedItem; synced: SyncedItem }[],
): Promise<void> {
  for (const { typed, synced } of pairs) {
    await transaction
      .update(orderItems)
      .set({
        listingTargetId: synced.listingTargetId,
        externalListingId: synced.externalListingId,
        unitPriceCents: synced.unitPriceCents,
      })
      .where(eq(orderItems.id, typed.id));
  }
}

const LISTED_ITEMS = 3;
const TITLE_LENGTH = 80;

/** "2 × Tênis, 1 × Bolsa", short enough for a notice whatever the sale's size. */
function itemList(items: readonly { title: string; quantity: number }[]): string {
  const listed = items
    .slice(0, LISTED_ITEMS)
    .map((item) => `${item.quantity} × ${clipText(item.title, TITLE_LENGTH)}`);
  const others = items.length - listed.length;
  return others > 0 ? `${listed.join(", ")} e mais ${others}` : listed.join(", ");
}

/**
 * What went to the supplier stays, since its parcel, payment and note were made from it; the
 * parcel's history and a notice say that the store sold something else.
 */
async function warnDifferentItems(
  transaction: Transaction,
  input: {
    sale: SyncedSale;
    orderId: string;
    parcels: readonly Parcel[];
    typed: readonly TypedItem[];
  },
): Promise<void> {
  const { sale, orderId, parcels } = input;
  const channel = channelSubject(sale.marketplace);
  const sold = itemList(sale.items);
  const typed = itemList(input.typed);
  const note = `Para esta venda, ${channel} informou ${sold}, mas o pedido foi digitado com ${typed}. Confira antes de enviar.`;
  if (parcels.length > 0) {
    await transaction.insert(shipmentEvents).values(
      parcels.map((parcel) => ({
        shipmentId: parcel.id,
        status: parcel.status,
        actor: SHIPMENT_ACTORS.sellbridge,
        note,
      })),
    );
  }
  await notifyWorkspace(transaction, {
    tenantId: sale.tenantId,
    event: "shipment_problem",
    dedupeKey: `order:${orderId}:typed_sale_differs`,
    content: typedSaleDiffersContent({
      orderId,
      externalOrderId: sale.externalOrderId,
      channel,
      sold,
      typed,
    }),
  });
}

/** Brings the typed items in line with the store's; true when they were removed. */
async function settleItems(
  transaction: Transaction,
  sale: SyncedSale,
  orderId: string,
): Promise<boolean> {
  const typed = await typedItemsOf(transaction, orderId);
  const comparison = compareSaleItems(typed, sale.items);
  await linkItems(transaction, comparison.pairs);
  // Nothing is left to prepare in a cancelled sale: its items only give their stock back.
  if (comparison.same || sale.cancelled) {
    return false;
  }
  const parcels = await transaction
    .select({ id: orderShipments.id, status: orderShipments.status })
    .from(orderShipments)
    .where(eq(orderShipments.orderId, orderId));
  if (parcels.length > 0 || !comparison.allKnown) {
    await warnDifferentItems(transaction, { sale, orderId, parcels, typed });
    return false;
  }
  await applyStockMoves(transaction, orderId, "cancelled");
  await transaction.delete(orderItems).where(eq(orderItems.orderId, orderId));
  return true;
}

/**
 * A sale typed by hand that its connected store brings later becomes the store's order: same
 * parcel, payment, note, stock hold and free sale, and from here on the marketplace's updates and
 * cancellation reach it. Runs under `lockSaleNumber`. Null when no typed order stands for it.
 */
export async function takeOverTypedSale(
  transaction: Transaction,
  sale: SyncedSale,
): Promise<TakenOverSale | null> {
  const order = await lockTypedOrder(transaction, sale);
  if (order === undefined) {
    return null;
  }
  await transaction
    .update(orders)
    .set({
      storeConnectionId: sale.storeConnectionId,
      externalOrderId: sale.externalOrderId,
      orderedAt: sale.orderedAt,
    })
    .where(eq(orders.id, order.id));
  return { orderId: order.id, itemsRemoved: await settleItems(transaction, sale, order.id) };
}
