import { storeHealth, type StoreHealth } from "@sellbridge/shared/store-attention";
import type { listStores } from "./stores.functions";

export type StoreWithActivity = Awaited<ReturnType<typeof listStores>>["stores"][number];

/** The facts the card reads to decide what a store needs. */
type StoreFacts = Pick<StoreWithActivity, "status" | "lastError" | "activity">;

/** A store that no longer syncs: its figures give way to the step that fixes it. */
export type StoreProblem = Exclude<StoreWithActivity["status"], "connected">;

/** What to say when the marketplace left no message of its own. */
const PROBLEM_FALLBACKS: Readonly<Record<StoreProblem, string>> = {
  expired: "A autorização da loja expirou",
  error: "A loja parou de atualizar",
  disconnected: "A loja foi desconectada",
};

/** A stored message as a sentence fragment: trimmed, without its closing period. */
export function trimMessage(message: string | null): string {
  return (message ?? "").trim().replace(/\.+$/, "");
}

/** Why a store stopped syncing, in the marketplace's words when it left any. */
export function problemMessage(status: StoreProblem, lastError: string | null): string {
  const message = trimMessage(lastError);
  if (message === "") {
    return PROBLEM_FALLBACKS[status];
  }
  return message;
}

/** A connected store with nothing live and nothing failing yet. */
export function isIdleStore(store: StoreFacts): boolean {
  const { failedListings, liveListings } = store.activity;
  return store.status === "connected" && liveListings === 0 && failedListings === 0;
}

const HEALTH_RANK: Readonly<Record<StoreHealth, number>> = {
  attention: 0,
  expired: 1,
  error: 1,
  connected: 2,
  disconnected: 3,
};

/**
 * What needs the reseller comes first (a failing refresh, then an access to renew), then the
 * stores selling, and the disconnected ones settle at the end. Ties keep the server's order.
 */
export function sortStoresByUrgency<Store extends StoreFacts>(stores: readonly Store[]): Store[] {
  return stores.toSorted(
    (left, right) => HEALTH_RANK[storeHealth(left)] - HEALTH_RANK[storeHealth(right)],
  );
}

/** The account's stores added up, for the strip above the cards. */
export interface StoresTotals {
  connected: number;
  total: number;
  needAttention: number;
  liveListings: number;
  orders: number;
  revenueCents: number;
}

/** Disconnected stores were left on purpose, so they count in the total but never as a problem. */
export function storesTotals(stores: readonly StoreFacts[]): StoresTotals {
  return stores.reduce<StoresTotals>(
    (totals, store) => {
      const health = storeHealth(store);
      return {
        connected: totals.connected + (store.status === "connected" ? 1 : 0),
        total: totals.total + 1,
        needAttention:
          totals.needAttention + (health === "connected" || health === "disconnected" ? 0 : 1),
        liveListings: totals.liveListings + store.activity.liveListings,
        orders: totals.orders + store.activity.orders,
        revenueCents: totals.revenueCents + store.activity.revenueCents,
      };
    },
    { connected: 0, total: 0, needAttention: 0, liveListings: 0, orders: 0, revenueCents: 0 },
  );
}
