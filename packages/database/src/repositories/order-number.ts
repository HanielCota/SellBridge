import { and, asc, eq, ne, or, sql } from "drizzle-orm";
import type { DatabaseExecutor, Transaction } from "../client.ts";
import { orders, storeConnections } from "../schema/index.ts";

type Marketplace = (typeof storeConnections.$inferSelect)["marketplace"];

/** One sale of one marketplace, whichever of the reseller's stores it is written under. */
export interface SaleNumber {
  readonly tenantId: string;
  readonly marketplace: Marketplace;
  readonly externalOrderId: string;
}

/** The number as compared: people type spaces, small letters and the "#" shown before it. */
function comparableNumber(externalOrderId: string): string {
  return externalOrderId.replaceAll(/^[\s#]+|\s+$/g, "").toUpperCase();
}

/** `comparableNumber` for the stored number: a typed sale keeps what the reseller wrote. */
const STORED_COMPARABLE_NUMBER = sql`upper(regexp_replace(${orders.externalOrderId}, '^[\\s#]+|\\s+$', '', 'g'))`;

/**
 * Makes the writes that create this sale run one after the other until the transaction ends. The
 * unique index covers one store only, and the typed and the synced sale go to different stores.
 * Take it before the billing tenant and the product rows, the order every sale write follows.
 */
export async function lockSaleNumber(transaction: Transaction, sale: SaleNumber): Promise<void> {
  const key = `${sale.tenantId}:${sale.marketplace}:${comparableNumber(sale.externalOrderId)}`;
  await transaction.execute(
    sql`select pg_advisory_xact_lock(hashtext('sale-number'), hashtext(${key}))`,
  );
}

/**
 * Renames the typed sale the reseller cancelled under this number, so the right one can be typed
 * with it: the unique index of the store keeps a number even after its sale is cancelled.
 */
export async function freeCancelledSaleNumber(
  transaction: Transaction,
  externalOrderId: string,
  storeConnectionId: string,
): Promise<void> {
  const renamed = `${externalOrderId} (cancelada`;
  const ofStore = eq(orders.storeConnectionId, storeConnectionId);
  const earlier = await transaction.$count(
    orders,
    and(ofStore, sql`starts_with(${orders.externalOrderId}, ${renamed})`),
  );
  await transaction
    .update(orders)
    .set({ externalOrderId: earlier === 0 ? `${renamed})` : `${renamed} ${earlier + 1})` })
    .where(
      and(ofStore, eq(orders.externalOrderId, externalOrderId), eq(orders.status, "cancelled")),
    );
}

/**
 * The order the reseller already has for this sale, in any store of the marketplace, connected or
 * not; the one the marketplace sent wins over a typed one. A typed sale the reseller cancelled no
 * longer holds its number: it was a mistake, and the right one can still come.
 */
export async function findOrderBySaleNumber(
  database: DatabaseExecutor,
  sale: SaleNumber,
): Promise<{ id: string; typedByHand: boolean } | undefined> {
  const [order] = await database
    .select({ id: orders.id, typedByHand: storeConnections.manual })
    .from(orders)
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(
      and(
        eq(orders.tenantId, sale.tenantId),
        eq(storeConnections.marketplace, sale.marketplace),
        eq(STORED_COMPARABLE_NUMBER, comparableNumber(sale.externalOrderId)),
        or(eq(storeConnections.manual, false), ne(orders.status, "cancelled")),
      ),
    )
    .orderBy(asc(storeConnections.manual), asc(orders.createdAt))
    .limit(1);
  return order;
}
