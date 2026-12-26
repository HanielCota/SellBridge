import type { ReturnReview } from "@sellbridge/shared/escrow-release";
import { and, eq, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orders } from "../schema/index.ts";

/** The orders of one store, by the marketplace's number, whose return review changed. */
export interface ReturnReviewChange {
  readonly storeConnectionId: string;
  readonly externalOrderIds: readonly string[];
  readonly now: Date;
}

/** An order's review columns as the money rule reads them. */
export function returnReviewOf(order: {
  returnReviewStartedAt: Date | null;
  returnReviewEndedAt: Date | null;
}): ReturnReview | null {
  if (order.returnReviewStartedAt === null) {
    return null;
  }
  return { startedAt: order.returnReviewStartedAt, endedAt: order.returnReviewEndedAt };
}

/**
 * The marketplace is reviewing these orders' returns. Repeating it changes nothing, and an order
 * SellBridge does not have, or already undone, is left out. Returns how many reviews started.
 */
export async function startReturnReviews(
  database: Database,
  change: ReturnReviewChange,
): Promise<number> {
  if (change.externalOrderIds.length === 0) {
    return 0;
  }
  const started = await database
    .update(orders)
    .set({
      returnReviewStartedAt: sql`coalesce(${orders.returnReviewStartedAt}, ${change.now.toISOString()}::timestamptz)`,
      returnReviewEndedAt: null,
    })
    .where(
      and(
        eq(orders.storeConnectionId, change.storeConnectionId),
        inArray(orders.externalOrderId, [...change.externalOrderIds]),
        notInArray(orders.status, ["cancelled", "returned"]),
        or(isNull(orders.returnReviewStartedAt), isNotNull(orders.returnReviewEndedAt)),
      ),
    )
    .returning({ id: orders.id });
  return started.length;
}

/**
 * The marketplace reports these orders without a review: any still open here ended, even when its
 * notice was lost. Returns how many reviews ended.
 */
export async function endReturnReviews(
  database: Database,
  change: ReturnReviewChange,
): Promise<number> {
  if (change.externalOrderIds.length === 0) {
    return 0;
  }
  const ended = await database
    .update(orders)
    .set({ returnReviewEndedAt: change.now })
    .where(
      and(
        eq(orders.storeConnectionId, change.storeConnectionId),
        inArray(orders.externalOrderId, [...change.externalOrderIds]),
        isNotNull(orders.returnReviewStartedAt),
        isNull(orders.returnReviewEndedAt),
      ),
    )
    .returning({ id: orders.id });
  return ended.length;
}
