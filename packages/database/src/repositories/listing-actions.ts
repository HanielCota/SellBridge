import { feeChannelOf } from "@sellbridge/shared/channel-fees";
import {
  assertPriceKeepsMargin,
  type FeeSchedule,
  type MercadoLivreStoreRates,
} from "@sellbridge/shared/fee-model";
import {
  unavailableListingMessage,
  unavailableReason,
} from "@sellbridge/shared/catalog-availability";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import type { ListingPauseReason } from "@sellbridge/shared/listing-pause-reasons";
import {
  canEditListingTitle,
  pauseTransition,
  RETRYABLE_TARGET_STATUS,
} from "@sellbridge/shared/listing-rules";
import {
  SHOPEE_BANNED_LEGACY_NOTICE_START,
  SHOPEE_BANNED_NOTICE_START,
} from "@sellbridge/shared/shopee-attributes";
import {
  and,
  count,
  countDistinct,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  notLike,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Database, DatabaseExecutor, Transaction } from "../client.ts";
import {
  listingFamilies,
  listings,
  listingTargets,
  storeConnections,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import type { BillingRules } from "@sellbridge/shared/billing";
import { assertBillingCapacity } from "./billing.ts";
import { assertNoneClosed } from "./closed-listings.ts";
import { availabilityColumns } from "./listing-overview.ts";
import { noMarketplaceHold } from "./sql/marketplace-hold.ts";
import { productWeightGrams } from "./sql/product-weight.ts";
import { targetMatchesStoreSupplier } from "./sql/store-supplier-match.ts";
import { shareLockListingSources } from "./lock-product-source.ts";

type TargetStatus = (typeof listingTargets.$inferSelect)["status"];

const SELLER: ListingPauseReason = "seller";
const DISCONNECTED: ListingPauseReason = "store_disconnected";
const BELOW_PRICE_FLOOR: ListingPauseReason = "price_below_floor";

/** What the reseller does to listings from the list: pause, resume, reprice, retry. */

async function requireTenantListings(
  database: DatabaseExecutor,
  tenantId: string,
  listingIds: readonly string[],
): Promise<void> {
  const [row] = await database
    .select({ total: count() })
    .from(listings)
    .where(and(eq(listings.tenantId, tenantId), inArray(listings.id, [...listingIds])));
  if ((row?.total ?? 0) !== new Set(listingIds).size) {
    throw notFoundError("Publicação não encontrada. Atualize a lista de publicações.");
  }
}

/**
 * Listings among `ids` the supplier keeps off the marketplaces, with the reason. Their product
 * and supplier rows stay share-locked until the caller's transaction ends, so an admin turning
 * them off waits for a resume in progress (and then pauses it) or the resume sees them off.
 */
async function unavailableAmong(executor: DatabaseExecutor, ids: readonly string[]) {
  await shareLockListingSources(executor, ids);
  const rows = await executor
    .select({ listingId: listings.id, ...availabilityColumns })
    .from(listings)
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .where(inArray(listings.id, [...ids]))
    .for("share", { of: [supplierProducts] });
  return rows.flatMap(({ listingId, ...availability }) => {
    const reason = unavailableReason(availability);
    return reason === null ? [] : [{ listingId, reason }];
  });
}

const DISCONNECTED_STORE_MESSAGE =
  "A loja deste anúncio está desconectada. Reconecte a loja em Lojas para pausar ou reativar.";

/** The target's store is still linked: a disconnected one has no access left to sync with. */
function targetOnLinkedStore(): SQL {
  return sql`exists (select 1 from ${storeConnections}
    where ${storeConnections.id} = ${listingTargets.storeConnectionId}
      and ${storeConnections.status} <> 'disconnected')`;
}

/** Whether any of the listings has a target in `status` on a disconnected store. */
async function hasTargetOnDisconnectedStore(
  executor: DatabaseExecutor,
  tenantId: string,
  listingIds: readonly string[],
  status: TargetStatus,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: listingTargets.id })
    .from(listingTargets)
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        inArray(listingTargets.listingId, [...listingIds]),
        eq(listingTargets.status, status),
        sql`not ${targetOnLinkedStore()}`,
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Pauses or resumes the listings in every store where they are live. Paused listings
 * are kept at zero stock on the marketplace by the sync job. Resuming skips products the
 * supplier keeps off, and refuses when every listing asked is one of them. Stores the reseller
 * disconnected are skipped, and refused when nothing else would change. Returns the targets
 * changed.
 */
export async function setListingsPaused(
  database: DatabaseExecutor,
  tenantId: string,
  listingIds: readonly string[],
  paused: boolean,
): Promise<number> {
  await requireTenantListings(database, tenantId, listingIds);
  return await database.transaction(async (transaction) => {
    const blocked = paused ? [] : await unavailableAmong(transaction, listingIds);
    const [firstBlocked] = blocked;
    if (firstBlocked && blocked.length === new Set(listingIds).size) {
      throw conflictError(unavailableListingMessage(firstBlocked.reason));
    }
    const blockedIds = new Set(blocked.map((row) => row.listingId));
    const transition = pauseTransition(paused);
    const changed = await transaction
      .update(listingTargets)
      .set({ status: transition.to, pauseRequested: paused, pauseReason: paused ? SELLER : null })
      .where(
        and(
          eq(listingTargets.tenantId, tenantId),
          inArray(
            listingTargets.listingId,
            listingIds.filter((id) => !blockedIds.has(id)),
          ),
          eq(listingTargets.status, transition.from),
          // A shop moved to another supplier keeps those listings paused.
          paused ? undefined : targetMatchesStoreSupplier(),
          paused ? undefined : noMarketplaceHold(),
          targetOnLinkedStore(),
        ),
      )
      .returning({ id: listingTargets.id });
    if (
      changed.length === 0 &&
      (await hasTargetOnDisconnectedStore(transaction, tenantId, listingIds, transition.from))
    ) {
      throw conflictError(DISCONNECTED_STORE_MESSAGE);
    }
    return changed.length;
  });
}

/**
 * Resumes, on the reconnected store only, the listings among `listingIds` its disconnection
 * paused. Products the supplier keeps off and shops moved to another supplier stay paused, and
 * so does anything the reseller paused. Returns the stores changed.
 */
export async function resumeStoreListingsPausedByDisconnection(
  database: Database,
  tenantId: string,
  storeConnectionId: string,
  listingIds: readonly string[],
): Promise<number> {
  if (listingIds.length === 0) {
    return 0;
  }
  return await database.transaction(async (transaction) => {
    const blocked = new Set(
      (await unavailableAmong(transaction, listingIds)).map((row) => row.listingId),
    );
    const resumed = await transaction
      .update(listingTargets)
      .set({ status: "published", pauseRequested: false, pauseReason: null })
      .where(
        and(
          eq(listingTargets.tenantId, tenantId),
          eq(listingTargets.storeConnectionId, storeConnectionId),
          inArray(
            listingTargets.listingId,
            listingIds.filter((id) => !blocked.has(id)),
          ),
          eq(listingTargets.status, "paused"),
          eq(listingTargets.pauseReason, DISCONNECTED),
          targetMatchesStoreSupplier(),
        ),
      )
      .returning({ id: listingTargets.id });
    return resumed.length;
  });
}

export interface ListingPriceChange {
  listingId: string;
  priceCents: number;
  /** The fees the price must cover, with the minimum margin (fee-model.ts). */
  feeSchedule: FeeSchedule;
  /** Mercado Livre's own numbers on the listing's stores, when they could be read. */
  mercadoLivreRates?: MercadoLivreStoreRates | null;
  /** What the reseller pays for the supplier's cost; the stored cost when left out. */
  resellerCostOf?: (supplierId: string, costCents: number) => Promise<number>;
}

/** The product a listing sells and the stores it sells on; null when it is not the tenant's. */
export async function findListingPricingScope(
  database: Database,
  tenantId: string,
  listingId: string,
): Promise<{ productId: string; storeIds: string[] } | null> {
  const rows = await database
    .select({
      productId: listings.supplierProductId,
      storeId: listingTargets.storeConnectionId,
    })
    .from(listings)
    .leftJoin(
      listingTargets,
      and(eq(listingTargets.listingId, listings.id), eq(listingTargets.tenantId, tenantId)),
    )
    .where(and(eq(listings.tenantId, tenantId), eq(listings.id, listingId)));
  const [first] = rows;
  if (first === undefined) {
    return null;
  }
  const storeIds = rows.flatMap((row) => (row.storeId === null ? [] : [row.storeId]));
  return { productId: first.productId, storeIds: [...new Set(storeIds)] };
}

/** The marketplaces the listing sells on, by its stores. */
async function listingMarketplaces(
  database: Database,
  tenantId: string,
  listingId: string,
): Promise<string[]> {
  const rows = await database
    .selectDistinct({ marketplace: storeConnections.marketplace })
    .from(listingTargets)
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(and(eq(listingTargets.tenantId, tenantId), eq(listingTargets.listingId, listingId)));
  return rows.map((row) => row.marketplace);
}

/**
 * Changes the sale price; the sync job sends it to every store where the listing is live. The
 * price must pay the fees of every marketplace the listing sells on, and stores a losing price
 * paused go back on sale with it.
 */
export async function updateListingPrice(
  database: Database,
  tenantId: string,
  change: ListingPriceChange,
): Promise<{ resumedStores: number }> {
  const { listingId, priceCents } = change;
  const [[row], marketplaces] = await Promise.all([
    database
      .select({
        supplierId: supplierProducts.supplierId,
        costCents: supplierProducts.costCents,
        weightGrams: productWeightGrams,
      })
      .from(listings)
      .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
      .where(and(eq(listings.tenantId, tenantId), eq(listings.id, listingId))),
    listingMarketplaces(database, tenantId, listingId),
  ]);
  if (row === undefined) {
    throw notFoundError("Publicação não encontrada. Atualize a lista de publicações.");
  }
  const channels = marketplaces.map(feeChannelOf);
  // The floor counts what the reseller pays, the same cost the price screens show.
  const costCents =
    change.resellerCostOf === undefined
      ? row.costCents
      : await change.resellerCostOf(row.supplierId, row.costCents);
  assertPriceKeepsMargin(
    priceCents,
    {
      costCents,
      weightGrams: row.weightGrams,
      mercadoLivreRates: change.mercadoLivreRates ?? null,
    },
    change.feeSchedule,
    channels.length === 0 ? [change.feeSchedule.channel] : channels,
  );
  return await database.transaction(async (transaction) => {
    await transaction
      .update(listings)
      .set({ priceCents })
      .where(and(eq(listings.tenantId, tenantId), eq(listings.id, listingId)));
    return { resumedStores: await resumeStoresPausedBelowFloor(transaction, tenantId, listingId) };
  });
}

/**
 * Puts back on sale the stores a losing price paused, now that the price pays: the way back the
 * pause promises. A product the supplier keeps off, a marketplace hold, a shop moved to another
 * supplier and a disconnected store keep them paused. Returns the stores resumed.
 */
async function resumeStoresPausedBelowFloor(
  transaction: Transaction,
  tenantId: string,
  listingId: string,
): Promise<number> {
  const blocked = await unavailableAmong(transaction, [listingId]);
  if (blocked.length > 0) {
    return 0;
  }
  const resumed = await transaction
    .update(listingTargets)
    .set({ status: "published", pauseRequested: false, pauseReason: null })
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        eq(listingTargets.listingId, listingId),
        eq(listingTargets.status, "paused"),
        eq(listingTargets.pauseReason, BELOW_PRICE_FLOOR),
        targetMatchesStoreSupplier(),
        noMarketplaceHold(),
        targetOnLinkedStore(),
      ),
    )
    .returning({ id: listingTargets.id });
  return resumed.length;
}

function familyListingIds(transaction: Transaction, tenantId: string, familyId: string) {
  return transaction
    .select({ id: listings.id })
    .from(listings)
    .where(and(eq(listings.tenantId, tenantId), eq(listings.familyId, familyId)));
}

async function lockTitleTargets(transaction: Transaction, tenantId: string, listingIds: SQL) {
  return transaction
    .select({ status: listingTargets.status, externalId: listingTargets.externalId })
    .from(listingTargets)
    .where(and(eq(listingTargets.tenantId, tenantId), listingIds))
    .for("update");
}

/**
 * Replaces the title of a listing no marketplace holds yet, so the retry publishes it. A listing
 * grouped with its colours and sizes is published under the group's name, so that name is the
 * one replaced, and every listing of the group must still be off the marketplaces. The stores
 * stay locked until the change commits: a retry cannot claim one meanwhile.
 *
 * @throws {AppError} NOT_FOUND when the listing is not the tenant's.
 * @throws {AppError} CONFLICT when a store is live, queued or already created the ad.
 */
export async function updateUnpublishedListingTitle(
  database: Database,
  tenantId: string,
  input: { listingId: string; title: string },
): Promise<void> {
  await requireTenantListings(database, tenantId, [input.listingId]);
  await database.transaction(async (transaction) => {
    const [listing] = await transaction
      .select({ familyId: listings.familyId })
      .from(listings)
      .where(and(eq(listings.tenantId, tenantId), eq(listings.id, input.listingId)));
    const familyId = listing?.familyId ?? null;
    const targets = await lockTitleTargets(
      transaction,
      tenantId,
      familyId === null
        ? eq(listingTargets.listingId, input.listingId)
        : inArray(listingTargets.listingId, familyListingIds(transaction, tenantId, familyId)),
    );
    const editable = canEditListingTitle(
      targets.map((target) => ({
        status: target.status,
        onMarketplace: target.externalId !== null,
      })),
    );
    if (!editable) {
      throw conflictError(
        "O título só pode ser corrigido enquanto o anúncio não entrou no ar em nenhuma loja.",
      );
    }
    if (familyId !== null) {
      await transaction
        .update(listingFamilies)
        .set({ name: input.title })
        .where(and(eq(listingFamilies.tenantId, tenantId), eq(listingFamilies.id, familyId)));
      return;
    }
    await transaction
      .update(listings)
      .set({ title: input.title })
      .where(and(eq(listings.tenantId, tenantId), eq(listings.id, input.listingId)));
  });
}

/** A retried store forgets its refusal, who had to fix it and the notice about it. */
const RETRY_RESET = {
  status: "pending",
  errorReason: null,
  errorFixedBy: null,
  supplierNotifiedAt: null,
  pauseRequested: false,
  coverTriesFrom: sql`now()`,
} as const;

/**
 * A store whose item Shopee banned: publishing it again creates a copy of the banned item in the
 * same shop, which Shopee may punish as a repeated listing, so no retry takes it.
 */
const SHOPEE_BANNED_PATTERNS = [
  `${SHOPEE_BANNED_NOTICE_START}%`,
  `${SHOPEE_BANNED_LEGACY_NOTICE_START}%`,
];

function bannedByShopee(): SQL | undefined {
  return or(...SHOPEE_BANNED_PATTERNS.map((pattern) => like(listingTargets.errorReason, pattern)));
}

function notBannedByShopee(): SQL | undefined {
  return or(
    isNull(listingTargets.errorReason),
    and(...SHOPEE_BANNED_PATTERNS.map((pattern) => notLike(listingTargets.errorReason, pattern))),
  );
}

/** Failed stores of the tenant a retry may publish again. */
function retryableTargetsOf(tenantId: string): SQL | undefined {
  return and(
    eq(listingTargets.tenantId, tenantId),
    eq(listingTargets.status, RETRYABLE_TARGET_STATUS),
    targetMatchesStoreSupplier(),
    notBannedByShopee(),
    isNull(listingTargets.closedAt),
  );
}

/** How many of the chosen listings a retry leaves out because Shopee banned their item. */
export async function countShopeeBannedListings(
  database: Database,
  tenantId: string,
  listingIds: readonly string[],
): Promise<number> {
  const [row] = await database
    .select({ value: countDistinct(listingTargets.listingId) })
    .from(listingTargets)
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        eq(listingTargets.status, RETRYABLE_TARGET_STATUS),
        inArray(listingTargets.listingId, listingIds),
        bannedByShopee(),
      ),
    );
  return row?.value ?? 0;
}

/**
 * Puts every failed store of the given listings back in the queue; returns their ids.
 * Stores Shopee banned stay out (see `countShopeeBannedListings`), and so do the ended ones. A
 * failed publication holds no plan slot, so the retry asks for them first (item 16 review).
 *
 * @throws {AppError} CONFLICT when nothing could be retried because the listing was ended.
 */
export async function resetListingErrorsForRetry(
  database: Database,
  tenantId: string,
  listingIds: readonly string[],
  options: { billing: BillingRules | null },
): Promise<string[]> {
  await requireTenantListings(database, tenantId, listingIds);
  return database.transaction(async (transaction) => {
    const blocked = await unavailableAmong(transaction, listingIds);
    const blockedIds = new Set(blocked.map((row) => row.listingId));
    const allowedIds = listingIds.filter((id) => !blockedIds.has(id));
    if (allowedIds.length === 0 && blocked[0] !== undefined) {
      throw conflictError(unavailableListingMessage(blocked[0].reason));
    }
    const retryableTargets = retryableTargetsOf(tenantId);
    const selectedGroups = transaction
      .select({ id: listingTargets.shopeeGroupId })
      .from(listingTargets)
      .where(
        and(
          retryableTargets,
          inArray(listingTargets.listingId, allowedIds),
          isNotNull(listingTargets.shopeeGroupId),
        ),
      );
    const failedTargets = and(
      retryableTargets,
      or(
        inArray(listingTargets.listingId, allowedIds),
        inArray(listingTargets.shopeeGroupId, selectedGroups),
      ),
    );
    if (options.billing !== null) {
      const [failed] = await transaction
        .select({
          value: count(
            sql`distinct coalesce(${listingTargets.shopeeGroupId}, ${listingTargets.id})`,
          ),
        })
        .from(listingTargets)
        .where(failedTargets);
      await assertBillingCapacity(transaction, {
        tenantId,
        rules: options.billing,
        resource: "listings",
        requested: failed?.value ?? 0,
      });
    }
    const reset = await transaction
      .update(listingTargets)
      .set(RETRY_RESET)
      .where(failedTargets)
      .returning({ id: listingTargets.id });
    if (reset.length === 0) {
      await assertNoneClosed(transaction, tenantId, listingIds);
    }
    return reset.map((row) => row.id);
  });
}
