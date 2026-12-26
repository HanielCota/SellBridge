import { AI_COVER_WAITING_REASON, COVER_CHOICE_NEEDED_REASON } from "@sellbridge/shared/listing-ai";
import { CLOSED_LISTING_REASON } from "@sellbridge/shared/listing-rules";
import { SHOPEE_BANNED_NOTICE } from "@sellbridge/shared/shopee-attributes";
import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { Database, Transaction } from "../client.ts";
import {
  listings,
  listingTargets,
  storeConnections,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import { persistTargetPublished } from "./listings.ts";
import { supplierActiveForResellers } from "./sql/sellable.ts";

/** A publication stopped at the AI cover that the marketplace had already taken, or begun to. */
export interface LeftoverCoverTarget {
  readonly id: string;
  readonly tenantId: string;
  readonly externalId: string | null;
  readonly externalUrl: string | null;
  readonly idempotencyKey: string;
  readonly shopeeGroupId: string | null;
  readonly supplierId: string;
  /** Resellers may still sell this supplier's products (switched on by the team and approved). */
  readonly supplierActive: boolean;
  readonly store: {
    readonly id: string;
    readonly marketplace: (typeof storeConnections.$inferSelect)["marketplace"];
    readonly externalShopId: string;
    readonly accessTokenEnc: string | null;
  };
}

/** Still stopped at the cover: a retry, a removal or an ending since then takes it out. */
function stoppedAtCover() {
  return and(
    eq(listingTargets.status, "error"),
    inArray(listingTargets.errorReason, [AI_COVER_WAITING_REASON, COVER_CHOICE_NEEDED_REASON]),
    isNull(listingTargets.closedAt),
    isNull(listingTargets.removalRequestedAt),
  );
}

/** Shopee publications created before the instant that migration 0162 left out (all tenants). */
export async function findLeftoverCoverTargets(
  database: Database,
  createdBefore: Date,
): Promise<LeftoverCoverTarget[]> {
  return database
    .select({
      id: listingTargets.id,
      tenantId: listingTargets.tenantId,
      externalId: listingTargets.externalId,
      externalUrl: listingTargets.externalUrl,
      idempotencyKey: listingTargets.idempotencyKey,
      shopeeGroupId: listingTargets.shopeeGroupId,
      supplierId: suppliers.id,
      supplierActive: sql<boolean>`${supplierActiveForResellers()}`.mapWith(Boolean),
      store: {
        id: storeConnections.id,
        marketplace: storeConnections.marketplace,
        externalShopId: storeConnections.externalShopId,
        accessTokenEnc: storeConnections.accessTokenEnc,
      },
    })
    .from(listingTargets)
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .where(
      and(
        stoppedAtCover(),
        eq(storeConnections.marketplace, "shopee"),
        lt(listingTargets.createdAt, createdBefore),
        or(isNotNull(listingTargets.externalId), isNotNull(listingTargets.creationStartedAt)),
      ),
    )
    .orderBy(asc(listingTargets.createdAt), asc(listingTargets.id));
}

/** Locks the targets and tells whether all of them are still stopped at the cover. */
async function lockStopped(transaction: Transaction, ids: readonly string[]): Promise<boolean> {
  const rows = await transaction
    .select({ id: listingTargets.id })
    .from(listingTargets)
    .where(and(inArray(listingTargets.id, [...ids]), stoppedAtCover()))
    .for("update");
  return rows.length === ids.length;
}

/** Shopee no longer has the item: the publication ends for good, like migration 0162 did. */
export async function closeLeftoverCoverTargets(
  database: Database,
  ids: readonly string[],
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    if (!(await lockStopped(transaction, ids))) {
      return false;
    }
    await transaction
      .update(listingTargets)
      .set({
        errorReason: CLOSED_LISTING_REASON,
        errorFixedBy: null,
        closedAt: new Date(),
      })
      .where(inArray(listingTargets.id, [...ids]));
    return true;
  });
}

/** Shopee banned the item: the notice says so and no retry can publish a copy of it. */
export async function markLeftoverCoverTargetsBanned(
  database: Database,
  ids: readonly string[],
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    if (!(await lockStopped(transaction, ids))) {
      return false;
    }
    await transaction
      .update(listingTargets)
      .set({ errorReason: SHOPEE_BANNED_NOTICE, errorFixedBy: null })
      .where(inArray(listingTargets.id, [...ids]));
    return true;
  });
}

/**
 * Shopee still sells the item: SellBridge looks after it again. With the supplier switched off it
 * lands paused, and the next sync sends zero stock, so nobody buys what cannot be shipped.
 */
export async function resumeLeftoverCoverTargets(
  database: Database,
  targets: readonly { id: string; externalId: string; externalUrl: string | null }[],
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    if (
      !(await lockStopped(
        transaction,
        targets.map(({ id }) => id),
      ))
    ) {
      return false;
    }
    for (const { id, externalId, externalUrl } of targets) {
      await persistTargetPublished(transaction, id, { externalId, externalUrl });
    }
    return true;
  });
}
