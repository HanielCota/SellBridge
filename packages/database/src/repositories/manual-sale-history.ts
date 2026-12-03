import { and, desc, eq, isNotNull, max } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orderItems, orders, storeConnections } from "../schema/index.ts";

/** Most products a reseller sells by hand fit here; more than this is a search, not a shortcut. */
const MAX_RECENT_PRODUCTS = 20;

/**
 * The catalog products the reseller already sold in manual sales, latest sale first, so the next
 * manual sale picks them in one tap instead of searching again. The caller keeps only those still
 * for sale (getSellableProducts).
 *
 * @param limit - How many products, between 1 and 20.
 */
export async function listRecentManualSaleProductIds(
  database: Database,
  tenantId: string,
  limit: number,
): Promise<string[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_RECENT_PRODUCTS) {
    throw new Error(
      `Recent manual sale products must be 1 to ${MAX_RECENT_PRODUCTS}, got ${limit}`,
    );
  }
  const lastSoldAt = max(orders.orderedAt);
  const rows = await database
    .select({ productId: orderItems.supplierProductId, lastSoldAt })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(
      and(
        eq(orderItems.tenantId, tenantId),
        eq(storeConnections.manual, true),
        isNotNull(orderItems.supplierProductId),
      ),
    )
    .groupBy(orderItems.supplierProductId)
    .orderBy(desc(lastSoldAt), orderItems.supplierProductId)
    .limit(limit);
  return rows.flatMap((row) => (row.productId === null ? [] : [row.productId]));
}
