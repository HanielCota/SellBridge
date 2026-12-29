import { and, eq, ne } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orders, storeConnections } from "../schema/index.ts";
import { findOrderBySaleNumber } from "./order-number.ts";

/** Why a marketplace sale never becomes an order of the store that brought it. */
export type SaleRefusal = "before_connection" | "kept_by_other_account";

export interface BroughtSale {
  readonly storeConnectionId: string;
  readonly externalOrderId: string;
  readonly orderedAt: Date;
}

/** The shop was connected in another account, which already has this sale and its parcels. */
async function isKeptByOtherAccount(
  database: Database,
  store: typeof storeConnections.$inferSelect,
  externalOrderId: string,
): Promise<boolean> {
  const [order] = await database
    .select({ id: orders.id })
    .from(storeConnections)
    .innerJoin(orders, eq(orders.storeConnectionId, storeConnections.id))
    .where(
      and(
        eq(storeConnections.marketplace, store.marketplace),
        eq(storeConnections.externalShopId, store.externalShopId),
        ne(storeConnections.tenantId, store.tenantId),
        eq(orders.externalOrderId, externalOrderId),
      ),
    )
    .limit(1);
  return order !== undefined;
}

/**
 * Whether a sale the marketplace sent must stay out: one made before the store's first connection
 * was already the reseller's to handle, and one another account holds may be with a supplier
 * there. Null lets it in, and a sale this account already has (typed by hand included) always is.
 *
 * @throws {Error} When the store connection does not exist.
 */
export async function findSaleRefusal(
  database: Database,
  sale: BroughtSale,
): Promise<SaleRefusal | null> {
  const store = await database.query.storeConnections.findFirst({
    where: eq(storeConnections.id, sale.storeConnectionId),
  });
  if (store === undefined) {
    throw new Error(`Store connection ${sale.storeConnectionId} not found`);
  }
  const refusal = await refusalOf(database, store, sale);
  if (refusal === null) {
    return null;
  }
  const known = await findOrderBySaleNumber(database, {
    tenantId: store.tenantId,
    marketplace: store.marketplace,
    externalOrderId: sale.externalOrderId,
  });
  return known === undefined ? refusal : null;
}

async function refusalOf(
  database: Database,
  store: typeof storeConnections.$inferSelect,
  sale: BroughtSale,
): Promise<SaleRefusal | null> {
  if (sale.orderedAt.getTime() < store.connectedAt.getTime()) {
    return "before_connection";
  }
  const kept = await isKeptByOtherAccount(database, store, sale.externalOrderId);
  return kept ? "kept_by_other_account" : null;
}
