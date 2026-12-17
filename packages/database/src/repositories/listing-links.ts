import { conflictError, notFoundError, validationError } from "@sellbridge/shared/errors";
import { and, eq, inArray, isNull, notExists } from "drizzle-orm";
import type { Database, Transaction } from "../client.ts";
import {
  marketplaceListingLinks,
  orderItems,
  orders,
  orderShipments,
  storeConnections,
} from "../schema/index.ts";
import { applyStockMoves } from "./stock-reservations.ts";

export interface OrderItemLink {
  readonly tenantId: string;
  readonly orderItemId: string;
  /** A product the reseller may sell; the caller checks it (getSellableProducts). */
  readonly supplierProductId: string;
  /** What the supplier charges for one unit now, in cents. */
  readonly costCents: number;
}

export interface OrderItemLinkResult {
  readonly orderId: string;
  /** Items now tied to the product: this one and the other waiting sales of the same ad. */
  readonly linkedItems: number;
  /** The ad is remembered, so its next sales arrive tied to the product. */
  readonly remembered: boolean;
  /** Items whose supplier stock moved; above zero, the marketplaces need a fresh count. */
  readonly stockMoves: number;
  /** Paid orders that got an item tied: each may now be complete enough to forward on its own. */
  readonly paidOrderIds: readonly string[];
}

/** Only marketplaces that send the ad (and size) of each sold item can have an outside ad linked. */
const LINKABLE_MARKETPLACES: ReadonlySet<string> = new Set(["shopee", "mercado_livre"]);

interface LockedItem {
  readonly orderId: string;
  readonly storeConnectionId: string;
  readonly externalListingId: string | null;
}

/** An order with a parcel was already forwarded: its items and costs are settled. */
function notForwarded(transaction: Transaction) {
  return notExists(
    transaction
      .select({ id: orderShipments.id })
      .from(orderShipments)
      .where(eq(orderShipments.orderId, orders.id)),
  );
}

async function lockUnlinkedItem(
  transaction: Transaction,
  link: OrderItemLink,
): Promise<LockedItem> {
  const [item] = await transaction
    .select({
      orderId: orderItems.orderId,
      supplierProductId: orderItems.supplierProductId,
      externalListingId: orderItems.externalListingId,
      storeConnectionId: orders.storeConnectionId,
      marketplace: storeConnections.marketplace,
      forwarded: orderShipments.id,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .leftJoin(orderShipments, eq(orderShipments.orderId, orders.id))
    .where(and(eq(orderItems.id, link.orderItemId), eq(orderItems.tenantId, link.tenantId)))
    .limit(1)
    .for("update", { of: orderItems });
  if (item === undefined) {
    throw notFoundError("Item do pedido não encontrado.");
  }
  if (!LINKABLE_MARKETPLACES.has(item.marketplace)) {
    throw validationError(
      "Só itens de pedidos da Shopee e do Mercado Livre podem ser ligados a um produto por aqui. Abra um chamado para a equipe ligar este item.",
    );
  }
  if (item.supplierProductId !== null) {
    throw conflictError("Este item já está ligado a um produto. Atualize a página para ver.");
  }
  if (item.forwarded !== null) {
    throw conflictError(
      "Este pedido já foi enviado ao fornecedor. Abra um chamado para a equipe conferir o item.",
    );
  }
  return item;
}

type OrderStatus = (typeof orders.$inferSelect)["status"];

interface WaitingItem {
  readonly id: string;
  readonly orderId: string;
  readonly status: OrderStatus;
}

/** The waiting items per order, so each order's stock moves follow its own status. */
function ordersOf(
  items: readonly WaitingItem[],
): { orderId: string; status: OrderStatus; itemIds: string[] }[] {
  const byOrder = new Map<string, { orderId: string; status: OrderStatus; itemIds: string[] }>();
  for (const item of items) {
    const order = byOrder.get(item.orderId);
    if (order === undefined) {
      byOrder.set(item.orderId, { orderId: item.orderId, status: item.status, itemIds: [item.id] });
      continue;
    }
    order.itemIds.push(item.id);
  }
  return [...byOrder.values()];
}

/** This item and, when its ad is known, every other unforwarded sale of that ad still unlinked. */
async function waitingItemsOfAd(
  transaction: Transaction,
  link: OrderItemLink,
  item: LockedItem,
): Promise<WaitingItem[]> {
  const sameItem = eq(orderItems.id, link.orderItemId);
  const sameAd =
    item.externalListingId === null
      ? sameItem
      : and(
          eq(orders.storeConnectionId, item.storeConnectionId),
          eq(orderItems.externalListingId, item.externalListingId),
          notForwarded(transaction),
        );
  return transaction
    .select({ id: orderItems.id, orderId: orderItems.orderId, status: orders.status })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(
      and(eq(orderItems.tenantId, link.tenantId), isNull(orderItems.supplierProductId), sameAd),
    )
    .orderBy(orderItems.id)
    .for("update", { of: orderItems });
}

async function rememberAd(
  transaction: Transaction,
  link: OrderItemLink,
  item: LockedItem,
): Promise<boolean> {
  if (item.externalListingId === null) {
    return false;
  }
  await transaction
    .insert(marketplaceListingLinks)
    .values({
      tenantId: link.tenantId,
      storeConnectionId: item.storeConnectionId,
      externalListingId: item.externalListingId,
      supplierProductId: link.supplierProductId,
    })
    .onConflictDoUpdate({
      target: [
        marketplaceListingLinks.storeConnectionId,
        marketplaceListingLinks.externalListingId,
      ],
      set: { supplierProductId: link.supplierProductId, updatedAt: new Date() },
    });
  return true;
}

/**
 * Ties an order item sold from an ad the reseller made directly on Shopee or Mercado Livre to a
 * catalog product, per size when the ad has several: the item takes the product's current cost
 * and holds its stock, the other waiting sales of the same ad and size go with it, and the ad is
 * remembered so its next orders arrive tied.
 *
 * @throws {AppError} Not found when the item is not the tenant's; validation when its store is
 *   neither Shopee nor Mercado Livre; conflict when it is already tied or its order was already
 *   forwarded.
 */
export async function linkOrderItemToProduct(
  database: Database,
  link: OrderItemLink,
): Promise<OrderItemLinkResult> {
  if (!Number.isSafeInteger(link.costCents) || link.costCents < 0) {
    throw new Error(`A linked product cost must be whole cents from 0, got ${link.costCents}`);
  }
  return database.transaction(async (transaction) => {
    const item = await lockUnlinkedItem(transaction, link);
    const waiting = await waitingItemsOfAd(transaction, link, item);
    const ids = waiting.map((waitingItem) => waitingItem.id);
    await transaction
      .update(orderItems)
      .set({ supplierProductId: link.supplierProductId, unitCostCents: link.costCents })
      .where(and(inArray(orderItems.id, ids), isNull(orderItems.supplierProductId)));
    let stockMoves = 0;
    const touchedOrders = ordersOf(waiting);
    for (const order of touchedOrders) {
      // Sequential on purpose: each order's moves write inside the same transaction.
      stockMoves += await applyStockMoves(transaction, order.orderId, order.status, order.itemIds);
    }
    const remembered = await rememberAd(transaction, link, item);
    const paidOrderIds = touchedOrders
      .filter((order) => order.status === "paid")
      .map((order) => order.orderId);
    return { orderId: item.orderId, linkedItems: ids.length, remembered, stockMoves, paidOrderIds };
  });
}
