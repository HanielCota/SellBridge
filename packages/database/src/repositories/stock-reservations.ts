import {
  stockMoveFor,
  type OrderStatus,
  type StockMove,
  type StockState,
} from "@sellbridge/shared/stock-reservation";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Database, DatabaseExecutor } from "../client.ts";
import { orderItems, orders, supplierProducts } from "../schema/index.ts";

interface StockItem {
  id: string;
  supplierProductId: string;
  quantity: number;
  stockState: StockState;
}

/**
 * Coming up short dates the shortage, once: a retry that is still short keeps the warning's
 * original date. Holding its units clears the date, so a date left on a released item means it
 * was let go while still short (`outOfStockWhenCancelled`).
 */
function shortSinceFor(next: StockState) {
  if (next === "short") {
    return { shortSince: sql`coalesce(${orderItems.shortSince}, now())` };
  }
  if (next === "reserved") {
    return { shortSince: null };
  }
  return {};
}

/** Moves the item to its next state; false when another write got there first. */
async function markItem(
  executor: DatabaseExecutor,
  item: StockItem,
  next: StockState,
): Promise<boolean> {
  const marked = await executor
    .update(orderItems)
    .set({ stockState: next, ...shortSinceFor(next) })
    .where(and(eq(orderItems.id, item.id), eq(orderItems.stockState, item.stockState)))
    .returning({ id: orderItems.id });
  return marked.length > 0;
}

/**
 * Sales move units but are not a new count from the supplier: `updated_at` keeps the date of
 * the last admin edit, which is what "estoque atualizado há X" tells the reseller.
 */
const KEEP_UPDATED_AT = { updatedAt: sql`${supplierProducts.updatedAt}` };

async function shiftShelf(
  executor: DatabaseExecutor,
  item: StockItem,
  change: { stock?: SQL; reservedStock?: SQL },
): Promise<void> {
  await executor
    .update(supplierProducts)
    .set({ ...change, ...KEEP_UPDATED_AT })
    .where(eq(supplierProducts.id, item.supplierProductId));
}

/**
 * Holds the units only if they are all still sellable. The row lock of the UPDATE serializes
 * sales of the same product, so two buyers can never both get the last unit.
 */
async function reserve(executor: DatabaseExecutor, item: StockItem): Promise<boolean> {
  const held = await executor
    .update(supplierProducts)
    .set({
      reservedStock: sql`${supplierProducts.reservedStock} + ${item.quantity}`,
      ...KEEP_UPDATED_AT,
    })
    .where(
      and(
        eq(supplierProducts.id, item.supplierProductId),
        sql`${supplierProducts.stock} - ${supplierProducts.reservedStock} >= ${item.quantity}`,
      ),
    )
    .returning({ id: supplierProducts.id });
  // The item row is locked by applyStockMoves, so this cannot miss; if it ever did, rolling back
  // beats keeping a hold that no item accounts for.
  if (!(await markItem(executor, item, held.length > 0 ? "reserved" : "short"))) {
    throw new Error("O item do pedido mudou durante a reserva de estoque");
  }
  return held.length > 0;
}

/** The units left the shelf: the hold (if any) becomes a real decrease of the shelf count. */
async function consume(executor: DatabaseExecutor, item: StockItem): Promise<void> {
  if (!(await markItem(executor, item, "consumed"))) {
    return;
  }
  const heldUnits = item.stockState === "reserved" ? item.quantity : 0;
  // The supplier shipped it even if our count was lower: the shelf may owe units until the next
  // count, and a return gives back exactly what left.
  await shiftShelf(executor, item, {
    stock: sql`${supplierProducts.stock} - ${item.quantity}`,
    reservedStock: sql`${supplierProducts.reservedStock} - ${heldUnits}`,
  });
}

/** Lets go of a hold: the units never left the shelf. */
async function release(executor: DatabaseExecutor, item: StockItem): Promise<void> {
  if (!(await markItem(executor, item, "released"))) {
    return;
  }
  await shiftShelf(executor, item, {
    reservedStock: sql`${supplierProducts.reservedStock} - ${item.quantity}`,
  });
}

/** Units that had shipped come back to the shelf (a return, or a cancel after shipping). */
async function restock(executor: DatabaseExecutor, item: StockItem): Promise<void> {
  if (!(await markItem(executor, item, "released"))) {
    return;
  }
  await shiftShelf(executor, item, { stock: sql`${supplierProducts.stock} + ${item.quantity}` });
}

/** Closes without moving units: a shortage held nothing, a return goes to the reseller. */
async function settle(executor: DatabaseExecutor, item: StockItem): Promise<void> {
  await markItem(executor, item, "released");
}

const MOVES: Record<
  Exclude<StockMove, "none">,
  (executor: DatabaseExecutor, item: StockItem) => Promise<unknown>
> = {
  reserve,
  consume,
  release,
  restock,
  settle,
};

/**
 * Brings the supplier stock in line with the order's status, inside the transaction that wrote
 * the order. Items are locked in product order, so two orders never wait on each other's rows
 * in opposite order. Items that are not one of our listings are left alone. Returns how many
 * items moved stock, so callers know whether the marketplaces need a fresh count.
 */
export async function applyStockMoves(
  executor: DatabaseExecutor,
  orderId: string,
  status: OrderStatus,
  itemIds?: readonly string[],
): Promise<number> {
  const items = await executor
    .select({
      id: orderItems.id,
      supplierProductId: orderItems.supplierProductId,
      quantity: orderItems.quantity,
      stockState: orderItems.stockState,
    })
    .from(orderItems)
    .where(
      and(
        eq(orderItems.orderId, orderId),
        itemIds === undefined ? undefined : inArray(orderItems.id, [...itemIds]),
      ),
    )
    .orderBy(asc(orderItems.supplierProductId), asc(orderItems.id))
    .for("update");
  let moved = 0;
  for (const item of items) {
    const move = stockMoveFor(status, item.stockState);
    if (item.supplierProductId === null || move === "none") {
      continue;
    }
    // Sequential on purpose: each move writes inside the same transaction.
    await MOVES[move](executor, { ...item, supplierProductId: item.supplierProductId });
    moved += 1;
  }
  return moved;
}

/**
 * Tries again to hold units for paid items that came up short, oldest shortage first, after the
 * admin raised a product's count. Without this a shortage waits for the marketplace to resend
 * the order, while the restocked units go back on sale to the next buyer. Items another write
 * holds are skipped (`skip locked`) instead of waited on; their own write settles them. Returns
 * how many items now hold their units.
 */
export async function reserveShortItems(
  database: Database,
  supplierProductIds: readonly string[],
): Promise<number> {
  if (supplierProductIds.length === 0) {
    return 0;
  }
  return await database.transaction(async (transaction) => {
    const items = await transaction
      .select({
        id: orderItems.id,
        supplierProductId: orderItems.supplierProductId,
        quantity: orderItems.quantity,
        stockState: orderItems.stockState,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(
        and(
          inArray(orderItems.supplierProductId, [...supplierProductIds]),
          eq(orderItems.stockState, "short"),
          eq(orders.status, "paid"),
        ),
      )
      // Product order, as sales take products (applyStockMoves), so the two never hold each
      // other's next product; within a product the oldest shortage still comes first.
      .orderBy(asc(orderItems.supplierProductId), asc(orderItems.shortSince), asc(orderItems.id))
      .for("update", { of: orderItems, skipLocked: true });
    let reserved = 0;
    for (const item of items) {
      if (item.supplierProductId === null) {
        continue;
      }
      // Sequential on purpose: the oldest shortage gets the restocked units first.
      if (await reserve(transaction, { ...item, supplierProductId: item.supplierProductId })) {
        reserved += 1;
      }
    }
    return reserved;
  });
}

/** The order's items whose units have left the supplier's shelf and not come back yet. */
export async function consumedItemIds(
  executor: DatabaseExecutor,
  orderId: string,
): Promise<string[]> {
  const rows = await executor
    .select({ id: orderItems.id })
    .from(orderItems)
    .where(and(eq(orderItems.orderId, orderId), eq(orderItems.stockState, "consumed")));
  return rows.map((row) => row.id);
}
