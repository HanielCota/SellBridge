import type { Database } from "@sellbridge/database";
import {
  closeLeftoverCoverTargets,
  findLeftoverCoverTargets,
  type LeftoverCoverTarget,
  markLeftoverCoverTargetsBanned,
  resumeLeftoverCoverTargets,
} from "@sellbridge/database/repositories";
import type {
  ShopeeItemReference,
  ShopeeItemStanding,
  StoreCredentials,
} from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import {
  handleStoreAuthError,
  resolveStoreCredentials,
  storeRateKey,
} from "../lib/store-access.ts";

/**
 * Runs once (a fixed job id kept in the queue): migration 0162 ended the publications stopped at
 * the AI cover, except those Shopee had already taken or begun to take. Shopee is asked about
 * each one, so an item that still sells is never cut off from its supplier.
 */
export const LEFTOVER_COVER_LISTINGS_JOB = "settle-leftover-cover-listings-2026-12";

/** When migration 0162 ran; what stopped at the cover after it stays as it is. */
const CLOSED_IN_BULK_AT = new Date("2026-12-23T21:43:00Z");

export interface LeftoverCoverDependencies {
  readonly database: Database;
  readonly cipher: TokenCipher;
  readonly acquireRateLimit: (key: string) => Promise<void>;
  readonly readStanding: (
    store: StoreCredentials,
    reference: ShopeeItemReference,
  ) => Promise<ShopeeItemStanding>;
}

type Outcome = "closed" | "resumed" | "banned" | "kept" | "undecided" | "changed" | "unread";

export type LeftoverCoverSummary = Record<Outcome, number>;

type LeftoverItem = readonly [LeftoverCoverTarget, ...LeftoverCoverTarget[]];

/** A Shopee ad is one item with all its colours, so its publications are settled together. */
function itemsOf(targets: readonly LeftoverCoverTarget[]): LeftoverItem[] {
  const items = new Map<string, LeftoverItem>();
  for (const target of targets) {
    const key = target.shopeeGroupId ?? target.id;
    const item = items.get(key);
    items.set(key, item === undefined ? [target] : [...item, target]);
  }
  return [...items.values()];
}

function referenceOf(item: LeftoverItem): ShopeeItemReference {
  const known = item.find(({ externalId }) => externalId !== null)?.externalId ?? null;
  if (known !== null) {
    return { externalId: known };
  }
  const [first] = item;
  return { publicationKey: first.shopeeGroupId ?? first.idempotencyKey };
}

async function resume(database: Database, item: LeftoverItem): Promise<Outcome> {
  const onShopee = item.flatMap(({ id, externalId, externalUrl }) =>
    externalId === null ? [] : [{ id, externalId, externalUrl }],
  );
  // Without the code of every colour, its sales and stock could not be matched.
  if (onShopee.length !== item.length) {
    return "kept";
  }
  return (await resumeLeftoverCoverTargets(database, onShopee)) ? "resumed" : "changed";
}

async function applyStanding(
  database: Database,
  item: LeftoverItem,
  standing: ShopeeItemStanding,
): Promise<Outcome> {
  const ids = item.map(({ id }) => id);
  if (standing === "gone") {
    return (await closeLeftoverCoverTargets(database, ids)) ? "closed" : "changed";
  }
  if (standing === "banned") {
    return (await markLeftoverCoverTargetsBanned(database, ids)) ? "banned" : "changed";
  }
  if (standing === "selling") {
    // An active supplier can still ship it, so the owner decides: nothing here may take it down.
    return item.some(({ supplierActive }) => supplierActive) ? "undecided" : resume(database, item);
  }
  return "kept";
}

async function settleItem(
  dependencies: LeftoverCoverDependencies,
  item: LeftoverItem,
): Promise<Outcome> {
  const [{ store, tenantId, supplierId, supplierActive }] = item;
  const context = {
    tenantId,
    storeConnectionId: store.id,
    supplierId,
    supplierActive,
    targetIds: item.map(({ id }) => id),
  };
  try {
    const credentials = resolveStoreCredentials(dependencies.cipher, store);
    if (credentials === null) {
      logger.warn("listing.leftover_cover_unread", { ...context, reason: "store_disconnected" });
      return "unread";
    }
    await dependencies.acquireRateLimit(storeRateKey(store));
    const standing = await dependencies.readStanding(credentials, referenceOf(item));
    const outcome = await applyStanding(dependencies.database, item, standing);
    logger.info("listing.leftover_cover_settled", { ...context, standing, outcome });
    return outcome;
  } catch (error) {
    await handleStoreAuthError(dependencies.database, store, error);
    logger.warn("listing.leftover_cover_unread", { ...context, error });
    return "unread";
  }
}

/**
 * Settles every leftover by what Shopee answers: gone ends for good, banned shows Shopee's notice,
 * selling goes back under SellBridge's care when its supplier is switched off, and stays as it is
 * otherwise, like a hidden one. This job changes nothing on Shopee itself.
 *
 * @throws {Error} When some item could not be read, so the job tries those again.
 */
export async function settleLeftoverCoverListings(
  dependencies: LeftoverCoverDependencies,
): Promise<LeftoverCoverSummary> {
  const targets = await findLeftoverCoverTargets(dependencies.database, CLOSED_IN_BULK_AT);
  const summary: LeftoverCoverSummary = {
    closed: 0,
    resumed: 0,
    banned: 0,
    kept: 0,
    undecided: 0,
    changed: 0,
    unread: 0,
  };
  // One at a time: the leftovers are few and share the stores' Shopee quota.
  for (const item of itemsOf(targets)) {
    summary[await settleItem(dependencies, item)] += item.length;
  }
  logger.info("listing.leftover_cover_run", { ...summary, candidates: targets.length });
  if (summary.unread > 0) {
    throw new Error(`Shopee could not be read for ${summary.unread} leftover publication(s).`);
  }
  return summary;
}
