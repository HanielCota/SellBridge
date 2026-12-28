import {
  findStoreToReconnect,
  type StoreConnectionSummary,
  upsertStoreConnection,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { enqueueStoreOrderCatchUp } from "@/lib/server/queues";

/**
 * How far back a reconnected store's sales are read. Its notifications are closed while it is
 * disconnected or has no access, so this reading is what brings them in; a month covers a store
 * left expired for weeks, where the old wait for the reconnection gave up after a day.
 */
const ORDER_CATCH_UP_WINDOW_MILLISECONDS = 30 * 24 * 60 * 60 * 1000;

/** Never before the store was first connected: older sales were never the reseller's here. */
export function orderCatchUpSince(firstConnectedAt: Date, now: Date): Date {
  const windowStart = now.getTime() - ORDER_CATCH_UP_WINDOW_MILLISECONDS;
  return new Date(Math.max(firstConnectedAt.getTime(), windowStart));
}

/** The store is connected either way; a failed request is logged with the store to retry it. */
async function requestOrderCatchUp(storeConnectionId: string, firstConnectedAt: Date) {
  const since = orderCatchUpSince(firstConnectedAt, new Date()).toISOString();
  try {
    await enqueueStoreOrderCatchUp({ storeConnectionId, since });
  } catch (error) {
    logger.error("store.order_catch_up_not_queued", { storeConnectionId, since, error });
  }
}

/** Saves a store and, when it was away, asks for the sales it missed: every connection path. */
export async function saveConnectedStore(
  input: Parameters<typeof upsertStoreConnection>[1],
): Promise<StoreConnectionSummary> {
  // Read before the save, which turns the store back to connected.
  const awaiting = await findStoreToReconnect(database, {
    tenantId: input.tenantId,
    marketplace: input.marketplace,
    externalShopId: input.externalShopId,
  });
  const store = await upsertStoreConnection(database, input);
  if (awaiting !== null) {
    await requestOrderCatchUp(store.id, awaiting.connectedAt);
  }
  return store;
}
