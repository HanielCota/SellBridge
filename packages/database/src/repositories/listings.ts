import type { BillingRules } from "@sellbridge/shared/billing";
import { assertBillingCapacity } from "./billing.ts";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { toPaginated, type Paginated, type Pagination } from "@sellbridge/shared/schemas";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { ListingEventData } from "@sellbridge/shared/public-api";
import type { CatalogAvailability } from "@sellbridge/shared/catalog-availability";
import type { Database, DatabaseExecutor, Transaction } from "../client.ts";
import { hasActiveTargets } from "./active-targets.ts";
import { recordApiEvent } from "./api-events.ts";
import { removeClosedListings } from "./closed-listings.ts";
import { containsPattern } from "./sql/search-pattern.ts";
import { supplierOpenColumn, supplierReceivingRuleMet } from "./sql/sellable.ts";
import { storeSupplierIds } from "./sql/store-supplier-match.ts";
import {
  listingFamilies,
  listings,
  listingTargets,
  shopeeProductCategories,
  storeConnections,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";
import type { RefusalFixer } from "@sellbridge/shared/refusal-fixers";
import {
  MARKETPLACE_HOLD_REASONS,
  type MarketplaceHoldReason,
} from "@sellbridge/shared/listing-pause-reasons";
import { notifyListingFailed } from "./notification-producers.ts";
import { assertPrivateProductPublication } from "./private-product-publication.ts";
import { publicationBlockedReason } from "./publication-completion.ts";

type ListingTargetStatus = (typeof listingTargets.$inferSelect)["status"];

export interface NewListingInput {
  /** Plan limits to enforce; null or absent where billing is off. */
  billing?: BillingRules | null;
  supplierProductId: string;
  title: string;
  description: string;
  priceCents: number;
  /** The gallery with the AI photos the reseller chose; absent = the supplier's photos. */
  imageUrls?: string[] | null;
  /** Answers to mandatory Shopee attributes the product sheet leaves unanswered. */
  shopeeAttributeAnswers?: ShopeeAttributeAnswer[] | null;
  useApprovedContent?: boolean;
}

export interface CreatedListing {
  listingId: string;
  targetIds: string[];
}

export function listingIdempotencyKey(listingId: string, storeConnectionId: string): string {
  return `${listingId}:${storeConnectionId}`;
}

/** The tenant's stores that already carry a listing of this product, by name; ended ones don't count. */
export async function storesListingProduct(
  executor: DatabaseExecutor,
  tenantId: string,
  supplierProductId: string,
): Promise<{ storeId: string; storeName: string }[]> {
  return executor
    .selectDistinct({ storeId: storeConnections.id, storeName: storeConnections.shopName })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        eq(listings.supplierProductId, supplierProductId),
        isNull(listingTargets.closedAt),
      ),
    )
    .orderBy(asc(storeConnections.shopName), asc(storeConnections.id));
}

/**
 * One listing per product and store. The stores are locked first, always in the same order, so
 * two publications of the same product wait for each other and the second one sees the first.
 */
async function assertNotListedYet(
  transaction: Transaction,
  tenantId: string,
  supplierProductId: string,
  storeConnectionIds: readonly string[],
): Promise<void> {
  await transaction
    .select({ id: storeConnections.id })
    .from(storeConnections)
    .where(
      and(
        eq(storeConnections.tenantId, tenantId),
        inArray(storeConnections.id, [...storeConnectionIds]),
      ),
    )
    .orderBy(asc(storeConnections.id))
    // "No key update" still serializes publications, but not the key-share lock a new order
    // takes on its store, which a manual sale does while holding the billing tenant this
    // publication locks next.
    .for("no key update");
  const listed = (await storesListingProduct(transaction, tenantId, supplierProductId)).find(
    (store) => storeConnectionIds.includes(store.storeId),
  );
  if (listed) {
    throw conflictError(
      `Este produto já está publicado em ${listed.storeName}. Edite o anúncio existente em Publicações.`,
    );
  }
}

export async function createListingWithTargets(
  database: DatabaseExecutor,
  tenantId: string,
  input: NewListingInput,
  storeConnectionIds: readonly string[],
): Promise<CreatedListing> {
  if (storeConnectionIds.length === 0) {
    throw conflictError("Escolha ao menos uma loja de destino");
  }
  return database.transaction(async (transaction) => {
    const { billing = null, ...values } = input;
    await assertNotListedYet(transaction, tenantId, values.supplierProductId, storeConnectionIds);
    await removeClosedListings(
      transaction,
      tenantId,
      [values.supplierProductId],
      storeConnectionIds,
    );
    await assertPrivateProductPublication(
      transaction,
      tenantId,
      values.supplierProductId,
      storeConnectionIds,
    );
    if (billing !== null) {
      // One plan slot per destination store (item 16, N7).
      await assertBillingCapacity(transaction, {
        tenantId,
        rules: billing,
        resource: "listings",
        requested: storeConnectionIds.length,
      });
    }
    const [listing] = await transaction
      .insert(listings)
      .values({ ...values, tenantId })
      .returning({ id: listings.id });
    if (!listing) {
      throw conflictError(
        "Não deu para criar a publicação. Tente de novo; se continuar, fale com o suporte.",
      );
    }
    const targets = await transaction
      .insert(listingTargets)
      .values(
        storeConnectionIds.map((storeConnectionId) => ({
          tenantId,
          listingId: listing.id,
          storeConnectionId,
          idempotencyKey: listingIdempotencyKey(listing.id, storeConnectionId),
          coverTriesFrom: sql`now()`,
        })),
      )
      .returning({ id: listingTargets.id });
    return { listingId: listing.id, targetIds: targets.map((target) => target.id) };
  });
}

export interface ListingTargetRow {
  id: string;
  status: ListingTargetStatus;
  errorReason: string | null;
  attempts: number;
  externalId: string | null;
  externalUrl: string | null;
  publishedAt: Date | null;
  updatedAt: Date;
  listingId: string;
  title: string;
  priceCents: number;
  costCents: number;
  sku: string;
  storeName: string;
  marketplace: (typeof storeConnections.$inferSelect)["marketplace"];
}

export interface ListingTargetFilters {
  status?: ListingTargetStatus | undefined;
  search?: string | undefined;
}

function listingTargetConditions(tenantId: string, filters: ListingTargetFilters): SQL | undefined {
  const conditions: SQL[] = [eq(listingTargets.tenantId, tenantId)];
  if (filters.status) {
    conditions.push(eq(listingTargets.status, filters.status));
  }
  if (filters.search) {
    conditions.push(ilike(listings.title, containsPattern(filters.search)));
  }
  return and(...conditions);
}

function selectListingTargetRows(database: Database) {
  return database
    .select({
      id: listingTargets.id,
      status: listingTargets.status,
      errorReason: listingTargets.errorReason,
      attempts: listingTargets.attempts,
      externalId: listingTargets.externalId,
      externalUrl: listingTargets.externalUrl,
      publishedAt: listingTargets.publishedAt,
      updatedAt: listingTargets.updatedAt,
      listingId: listings.id,
      title: listings.title,
      priceCents: listings.priceCents,
      costCents: supplierProducts.costCents,
      sku: supplierProducts.sku,
      storeName: storeConnections.shopName,
      marketplace: storeConnections.marketplace,
    })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId));
}

export async function listListingTargets(
  database: Database,
  tenantId: string,
  filters: ListingTargetFilters,
  pagination: Pagination,
): Promise<Paginated<ListingTargetRow> & { hasActive: boolean }> {
  const where = listingTargetConditions(tenantId, filters);
  const [rows, totals, hasActive] = await Promise.all([
    selectListingTargetRows(database)
      .where(where)
      .orderBy(desc(listingTargets.createdAt), desc(listingTargets.id))
      .limit(pagination.pageSize)
      .offset((pagination.page - 1) * pagination.pageSize),
    database
      .select({ total: count() })
      .from(listingTargets)
      .innerJoin(listings, eq(listings.id, listingTargets.listingId))
      .where(where),
    hasActiveTargets(database, tenantId),
  ]);
  return { ...toPaginated(rows, totals.at(0)?.total ?? 0, pagination), hasActive };
}

export interface TargetForPublishing {
  target: typeof listingTargets.$inferSelect;
  listing: typeof listings.$inferSelect;
  product: typeof supplierProducts.$inferSelect;
  store: typeof storeConnections.$inferSelect;
  /** The suppliers the shop sells, as `store_suppliers` holds them; empty while it is pending. */
  storeSupplierIds: string[];
  availability: CatalogAvailability;
  source: Pick<typeof suppliers.$inferSelect, "catalogKind" | "ownerTenantId">;
  /** The supplier may sell under the admin's receiving-account rule. */
  supplierReceivingRuleMet: boolean;
  /** The grid family name the item goes out under; null for a plain product's listing. */
  familyName: string | null;
  /**
   * The family is products the reseller grouped herself, not a supplier grid: a marketplace that
   * cannot group them publishes each one alone, as before (decision of 02/12/2026).
   */
  familyFromSelection: boolean;
  /** The Shopee category the reseller picked for the product; null when Shopee suggests it. */
  shopeeCategoryId: number | null;
}

async function publicationRows(database: Database, tenantId: string, condition: SQL) {
  const rows = await database
    .select({
      target: listingTargets,
      listing: listings,
      product: supplierProducts,
      store: storeConnections,
      storeSupplierIds: storeSupplierIds(storeConnections.id),
      supplierActive: suppliers.active,
      supplierOpen: supplierOpenColumn(),
      source: { catalogKind: suppliers.catalogKind, ownerTenantId: suppliers.ownerTenantId },
      supplierReceivingRuleMet: sql<boolean>`${supplierReceivingRuleMet()}`.mapWith(Boolean),
      familyName: listingFamilies.name,
      familyFromSelection:
        sql<boolean>`(${listingFamilies.id} is not null and ${listingFamilies.modelId} is null)`.mapWith(
          Boolean,
        ),
      shopeeCategoryId: shopeeProductCategories.categoryId,
    })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .leftJoin(listingFamilies, eq(listingFamilies.id, listings.familyId))
    .leftJoin(
      shopeeProductCategories,
      and(
        eq(shopeeProductCategories.tenantId, listings.tenantId),
        eq(shopeeProductCategories.supplierProductId, listings.supplierProductId),
      ),
    )
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(and(eq(listingTargets.tenantId, tenantId), condition))
    .orderBy(asc(listingTargets.id));
  return rows.map(({ supplierActive, supplierOpen, ...row }): TargetForPublishing => ({
    ...row,
    availability: {
      productActive:
        row.product.active &&
        row.product.reviewStatus === "approved" &&
        row.store.tenantId === tenantId &&
        row.listing.tenantId === tenantId &&
        (row.source.catalogKind === "supplier" || row.source.ownerTenantId === tenantId),
      supplierActive,
      supplierOpen,
      priceCoversCost: row.listing.priceCents > row.product.costCents,
    },
  }));
}

export async function getTargetForPublishing(
  database: Database,
  tenantId: string,
  listingTargetId: string,
): Promise<TargetForPublishing> {
  const [row] = await publicationRows(database, tenantId, eq(listingTargets.id, listingTargetId));

  if (!row) {
    throw notFoundError("Publicação não encontrada. Atualize a lista de publicações.");
  }

  return row;
}

export function getShopeeGroupTargets(database: Database, tenantId: string, groupId: string) {
  return publicationRows(database, tenantId, eq(listingTargets.shopeeGroupId, groupId));
}

function lockShopeeGroup(transaction: Transaction, tenantId: string, groupId: string) {
  return transaction
    .select({
      id: listingTargets.id,
      status: listingTargets.status,
      attempts: listingTargets.attempts,
      coverTriesFrom: listingTargets.coverTriesFrom,
      pauseRequested: listingTargets.pauseRequested,
      removalRequestedAt: listingTargets.removalRequestedAt,
      closedAt: listingTargets.closedAt,
    })
    .from(listingTargets)
    .where(and(eq(listingTargets.tenantId, tenantId), eq(listingTargets.shopeeGroupId, groupId)))
    .orderBy(asc(listingTargets.id))
    .for("update");
}

/** AI runs before the claim. A late result must not undo a claim, removal or retry. */
export async function recordPreparationFailure(
  database: Database,
  snapshot: readonly TargetForPublishing[],
  reason: string,
  final: boolean,
): Promise<boolean> {
  const first = snapshot[0]?.target;
  if (!first) return false;
  const { tenantId, shopeeGroupId } = first;
  return database.transaction(async (transaction) => {
    const current =
      shopeeGroupId === null
        ? await transaction
            .select()
            .from(listingTargets)
            .where(and(eq(listingTargets.tenantId, tenantId), eq(listingTargets.id, first.id)))
            .for("update")
        : await lockShopeeGroup(transaction, tenantId, shopeeGroupId);
    const expected = new Map(snapshot.map(({ target }) => [target.id, target]));
    if (
      current.length !== expected.size ||
      current.some((row) => {
        const previous = expected.get(row.id);
        return (
          (row.status !== "pending" && !(final && row.status === "error")) ||
          row.removalRequestedAt !== null ||
          previous?.status !== row.status ||
          previous.attempts !== row.attempts ||
          previous.coverTriesFrom?.getTime() !== row.coverTriesFrom?.getTime()
        );
      })
    )
      return false;

    const ended = final || current.some((row) => row.pauseRequested);
    for (const row of current) {
      if (row.status === "pending")
        await persistTargetFailed(transaction, row.id, reason, { final: ended });
    }
    return true;
  });
}

export async function claimShopeeGroup(database: Database, tenantId: string, groupId: string) {
  return database.transaction(async (transaction) => {
    const rows = await lockShopeeGroup(transaction, tenantId, groupId);

    // A group the reseller asked to delete is never created on Shopee.
    const blocked = rows.some(
      ({ status, removalRequestedAt, closedAt }) =>
        status !== "pending" || removalRequestedAt !== null || closedAt !== null,
    );
    if (rows.length === 0 || blocked) {
      return false;
    }

    await transaction
      .update(listingTargets)
      .set({ status: "publishing", attempts: sql`${listingTargets.attempts} + 1` })
      .where(
        inArray(
          listingTargets.id,
          rows.map(({ id }) => id),
        ),
      );
    return true;
  });
}

/**
 * Moves a pending target to "publishing" and reports whether this caller won it. Only one job
 * can call the marketplace for a target: a duplicate job, a re-enqueue or a stalled re-run
 * finds it no longer pending and backs off instead of creating a second listing.
 */
export async function claimTargetForPublishing(
  database: Database,
  listingTargetId: string,
): Promise<boolean> {
  const claimed = await database
    .update(listingTargets)
    .set({ status: "publishing", attempts: sql`${listingTargets.attempts} + 1` })
    .where(
      and(
        eq(listingTargets.id, listingTargetId),
        eq(listingTargets.status, "pending"),
        eq(listingTargets.pauseRequested, false),
        isNull(listingTargets.removalRequestedAt),
        isNull(listingTargets.closedAt),
      ),
    )
    .returning({ id: listingTargets.id });
  return claimed.length > 0;
}

export interface StalePendingTarget {
  tenantId: string;
  listingTargetId: string;
  updatedAt: Date;
}

/**
 * Pending targets untouched since `olderThan`: their job never reached the queue (Redis was
 * down when the listing was created) or was lost. All tenants; used by the worker relay.
 */
export async function findStalePendingTargets(
  database: Database,
  olderThan: Date,
  limit = 100,
): Promise<StalePendingTarget[]> {
  return database
    .select({
      tenantId: listingTargets.tenantId,
      listingTargetId: listingTargets.id,
      updatedAt: listingTargets.updatedAt,
    })
    .from(listingTargets)
    .where(and(eq(listingTargets.status, "pending"), lt(listingTargets.updatedAt, olderThan)))
    .orderBy(asc(listingTargets.updatedAt))
    .limit(limit);
}

/** A target the sweep turned into an error, for the log support reads. */
export interface StalledPublication {
  readonly tenantId: string;
  readonly listingTargetId: string;
  readonly storeId: string;
}

/**
 * Ends publications stuck in "publishing" since `olderThan`: the worker died mid-call or the
 * result could not be saved. They become "error" (with `listing.failed`) instead of being
 * retried, because the marketplace may already have the listing.
 */
export async function failStalledPublications(
  database: Database,
  olderThan: Date,
  reason: string,
): Promise<StalledPublication[]> {
  return database.transaction(async (transaction) => {
    const age = lt(listingTargets.updatedAt, olderThan);
    const publishing = eq(listingTargets.status, "publishing");
    const groupIds = transaction
      .select({ id: listingTargets.shopeeGroupId })
      .from(listingTargets)
      .where(and(publishing, age, isNotNull(listingTargets.shopeeGroupId)));
    const stalled = await transaction
      .update(listingTargets)
      .set({ status: "error", errorReason: reason, errorFixedBy: null })
      .where(and(publishing, or(age, inArray(listingTargets.shopeeGroupId, groupIds))))
      .returning(listingEventColumns);
    for (const row of stalled.toSorted((first, second) =>
      first.tenantId.localeCompare(second.tenantId),
    )) {
      await recordListingEvent(transaction, "listing.failed", row);
    }
    return stalled.map(({ tenantId, listingTargetId, storeId }) => ({
      tenantId,
      listingTargetId,
      storeId,
    }));
  });
}

/** Columns a listing event needs, read back from the same UPDATE that changed the target. */
const listingEventColumns = {
  tenantId: listingTargets.tenantId,
  listingId: listingTargets.listingId,
  listingTargetId: listingTargets.id,
  storeId: listingTargets.storeConnectionId,
  status: listingTargets.status,
  externalUrl: listingTargets.externalUrl,
  errorReason: listingTargets.errorReason,
};

type ListingEventRow = { tenantId: string } & ListingEventData;

async function recordListingEvent(
  transaction: DatabaseExecutor,
  type: "listing.published" | "listing.failed",
  row: ListingEventRow | undefined,
): Promise<void> {
  if (!row) {
    return;
  }
  const { tenantId, ...data } = row;
  await recordApiEvent(transaction, { tenantId, type, data });
}

/**
 * States a late publish result may still land on. "error" is included: the stalled sweeper may
 * have given up on a call that then succeeded, and the listing is live. A target already
 * "published" or "paused" belongs to another attempt and is never overwritten.
 */
const PUBLISH_RESULT_STATUSES = ["pending", "publishing", "error"] as const;

/** A failure only applies while a publication is in flight, never over a finished one. */
const FAILURE_STATUSES = ["pending", "publishing"] as const;

type PublishedTarget = {
  externalId: string;
  externalUrl: string | null;
  descriptionError?: string | null;
  publishedDescription?: string;
};

export async function persistTargetPublished(
  transaction: Transaction,
  listingTargetId: string,
  result: PublishedTarget,
): Promise<void> {
  const blockedReason = await publicationBlockedReason(transaction, listingTargetId);
  const mayPublish = blockedReason === null;
  const [updated] = await transaction
    .update(listingTargets)
    .set({
      externalId: result.externalId,
      externalUrl: result.externalUrl,
      status: sql`case when ${listingTargets.pauseRequested} or ${!mayPublish} then 'paused'::listing_target_status else 'published'::listing_target_status end`,
      pauseRequested: sql`${listingTargets.pauseRequested} or ${!mayPublish}`,
      // A pause asked meanwhile keeps its reason; one the rules impose names the rule.
      pauseReason: sql`case when ${listingTargets.pauseRequested} then coalesce(${listingTargets.pauseReason}, 'seller') else ${blockedReason}::text end`,
      errorReason: null,
      errorFixedBy: null,
      supplierNotifiedAt: null,
      publishedAt: new Date(),
      // A refused description keeps the listing live, with the warning on its card (13.b).
      descriptionError: result.descriptionError ?? null,
      publishedDescription: result.publishedDescription ?? null,
      descriptionFailedAt: (result.descriptionError ?? null) === null ? null : new Date(),
      descriptionAttempts: 0,
    })
    .where(
      and(
        eq(listingTargets.id, listingTargetId),
        inArray(listingTargets.status, PUBLISH_RESULT_STATUSES),
      ),
    )
    .returning(listingEventColumns);
  if (!updated) {
    throw notFoundError("Esta publicação já foi feita ou não existe mais. Atualize a página.");
  }
  await recordListingEvent(transaction, "listing.published", updated);
}

export async function markTargetPublished(
  database: Database,
  listingTargetId: string,
  result: PublishedTarget,
): Promise<void> {
  await database.transaction((transaction) =>
    persistTargetPublished(transaction, listingTargetId, result),
  );
}

/**
 * Records a failed attempt. While retries remain the target goes back to "pending" (with the
 * reason visible); on the final attempt it becomes "error" and integrators hear about it
 * (`listing.failed`). Intermediate failures are not events: they may still succeed. A late
 * failure, after the target was published, paused or ended by the stalled sweeper, changes
 * nothing.
 */
interface FailureOptions {
  final: boolean;
  /** Who has to act on the refusal, when it is the supplier's data or the title. */
  fixedBy?: RefusalFixer | null;
}

async function persistTargetFailed(
  transaction: Transaction,
  listingTargetId: string,
  reason: string,
  options: FailureOptions,
): Promise<void> {
  const [updated] = await transaction
    .update(listingTargets)
    .set({
      status: sql`case when ${listingTargets.pauseRequested} or ${options.final} then 'error'::listing_target_status else 'pending'::listing_target_status end`,
      errorReason: reason,
      errorFixedBy: options.fixedBy ?? null,
    })
    .where(
      and(eq(listingTargets.id, listingTargetId), inArray(listingTargets.status, FAILURE_STATUSES)),
    )
    .returning(listingEventColumns);
  if (!options.final && updated?.status !== "error") {
    return;
  }
  await recordListingEvent(transaction, "listing.failed", updated);
  if (updated !== undefined) {
    await notifyListingFailed(transaction, listingTargetId, new Date());
  }
}

export async function markTargetFailed(
  database: Database,
  listingTargetId: string,
  reason: string,
  options: FailureOptions,
): Promise<void> {
  await database.transaction((transaction) =>
    persistTargetFailed(transaction, listingTargetId, reason, options),
  );
}

/** A publication can only end while it is on the marketplace. */
const LIVE_TARGET_STATUSES = ["published", "paused"] as const;

/**
 * The marketplace closed or deleted the item, so it can never be synced again. The target turns
 * "error" with the reason: the stock, price and description syncs leave it, and "Reprocessar"
 * publishes a new item. What was sent to the old item and its creation guard are cleared.
 * Integrators and the reseller hear about it like any final failure. Returns whether it ended now.
 */
export async function markTargetListingEnded(
  database: Database,
  listingTargetId: string,
  reason: string,
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    const [target] = await transaction
      .select({ groupId: listingTargets.shopeeGroupId })
      .from(listingTargets)
      .where(eq(listingTargets.id, listingTargetId));
    const updated = await transaction
      .update(listingTargets)
      .set({
        status: "error",
        errorReason: reason,
        errorFixedBy: null,
        syncedStock: null,
        syncedPriceCents: null,
        syncError: null,
        descriptionError: null,
        descriptionFailedAt: null,
        descriptionAttempts: 0,
        creationStartedAt: null,
        shopeeVariationStartedAt: null,
      })
      .where(
        and(
          target?.groupId
            ? eq(listingTargets.shopeeGroupId, target.groupId)
            : eq(listingTargets.id, listingTargetId),
          inArray(listingTargets.status, LIVE_TARGET_STATUSES),
        ),
      )
      .returning(listingEventColumns);
    for (const row of updated) {
      await recordListingEvent(transaction, "listing.failed", row);
      await notifyListingFailed(transaction, row.listingTargetId, new Date());
    }

    return updated.length > 0;
  });
}

/**
 * The marketplace paused the item or put it under review: a publication on the air shows it as
 * paused with that reason. One SellBridge or the reseller paused keeps its own reason. Returns
 * whether it changed.
 */
export async function markTargetHeldByMarketplace(
  database: Database,
  listingTargetId: string,
  reason: MarketplaceHoldReason,
): Promise<boolean> {
  const updated = await database
    .update(listingTargets)
    .set({ status: "paused", pauseReason: reason })
    .where(
      and(
        eq(listingTargets.id, listingTargetId),
        or(
          eq(listingTargets.status, "published"),
          and(
            eq(listingTargets.status, "paused"),
            inArray(listingTargets.pauseReason, [...MARKETPLACE_HOLD_REASONS]),
            ne(listingTargets.pauseReason, reason),
          ),
        ),
        eq(listingTargets.pauseRequested, false),
      ),
    )
    .returning({ id: listingTargets.id });
  return updated.length > 0;
}

/**
 * The marketplace sells the item again: a publication it held goes back on the air, or stays
 * paused with the reason a SellBridge rule imposes meanwhile. Returns whether it changed.
 */
export async function releaseTargetHeldByMarketplace(
  database: Database,
  listingTargetId: string,
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    const blockedReason = await publicationBlockedReason(transaction, listingTargetId);
    const updated = await transaction
      .update(listingTargets)
      .set(
        blockedReason === null
          ? { status: "published", pauseReason: null }
          : { status: "paused", pauseReason: blockedReason },
      )
      .where(
        and(
          eq(listingTargets.id, listingTargetId),
          eq(listingTargets.status, "paused"),
          eq(listingTargets.pauseRequested, false),
          inArray(listingTargets.pauseReason, [...MARKETPLACE_HOLD_REASONS]),
        ),
      )
      .returning({ id: listingTargets.id });
    return updated.length > 0;
  });
}

/** The store's publications that are on the air with this marketplace item. */
export async function listLiveTargetsOfMarketplaceItem(
  database: Database,
  input: { storeConnectionId: string; externalItemId: string },
): Promise<{ id: string; tenantId: string }[]> {
  return database
    .select({ id: listingTargets.id, tenantId: listingTargets.tenantId })
    .from(listingTargets)
    .where(
      and(
        eq(listingTargets.storeConnectionId, input.storeConnectionId),
        eq(listingTargets.externalId, input.externalItemId),
        inArray(listingTargets.status, LIVE_TARGET_STATUSES),
      ),
    );
}

/**
 * The claim a publish job holds: `attempts` only grows, so it tells this run apart from a
 * later one that reclaimed the target after the stalled sweeper and a reprocess.
 */
export interface PublicationClaim {
  readonly listingTargetId: string;
  readonly attempts: number;
}

export interface ShopeeGroupClaim {
  tenantId: string;
  groupId: string;
  attempts: ReadonlyMap<string, number>;
}

async function validateShopeeGroupClaim(transaction: Transaction, claim: ShopeeGroupClaim) {
  const rows = await lockShopeeGroup(transaction, claim.tenantId, claim.groupId);

  if (
    rows.length !== claim.attempts.size ||
    rows.some(
      ({ id, status, attempts }) => status !== "publishing" || claim.attempts.get(id) !== attempts,
    )
  ) {
    throw conflictError("A publicação não está mais em processamento");
  }

  return rows;
}

export async function setShopeeGroupProgress(
  database: Database,
  claim: ShopeeGroupClaim,
  field: "creationStartedAt" | "shopeeVariationStartedAt",
  started: boolean,
) {
  await database.transaction(async (transaction) => {
    await validateShopeeGroupClaim(transaction, claim);
    await transaction
      .update(listingTargets)
      .set({ [field]: started ? new Date() : null })
      .where(eq(listingTargets.shopeeGroupId, claim.groupId));
  });
}

export async function saveShopeeGroupModels(
  database: Database,
  claim: ShopeeGroupClaim,
  models: readonly (PublishedTarget & { targetId: string })[],
) {
  const byTarget = new Map(models.map((model) => [model.targetId, model]));

  await database.transaction(async (transaction) => {
    const rows = await validateShopeeGroupClaim(transaction, claim);

    if (models.length !== rows.length || rows.some(({ id }) => !byTarget.has(id))) {
      throw conflictError("A Shopee não confirmou todas as variações");
    }

    for (const { targetId, externalId, externalUrl } of models) {
      await transaction
        .update(listingTargets)
        .set({ externalId, externalUrl })
        .where(eq(listingTargets.id, targetId));
    }
  });
}

export async function markShopeeGroupPublished(
  database: Database,
  claim: ShopeeGroupClaim,
  models: readonly (PublishedTarget & { targetId: string })[],
) {
  await database.transaction(async (transaction) => {
    await validateShopeeGroupClaim(transaction, claim);

    for (const model of models) {
      await persistTargetPublished(transaction, model.targetId, model);
    }
  });
}

export async function markShopeeGroupFailed(
  database: Database,
  claim: ShopeeGroupClaim,
  failure: { reason: string; final: boolean; fixedBy?: RefusalFixer | null },
) {
  const { reason, final, fixedBy = null } = failure;
  await database.transaction(async (transaction) => {
    const rows = await lockShopeeGroup(transaction, claim.tenantId, claim.groupId);

    if (
      rows.length !== claim.attempts.size ||
      rows.some(
        ({ id, attempts, status }) =>
          status !== "publishing" || claim.attempts.get(id) !== attempts,
      )
    ) {
      return;
    }

    const ended = final || rows.some(({ pauseRequested }) => pauseRequested);

    for (const { id } of rows) {
      await persistTargetFailed(transaction, id, reason, { final: ended, fixedBy });
    }
  });
}

/**
 * Persisted before the remote POST; survives a worker crash or a lost response. Only the run
 * holding the current claim may start the creation, so a stale run cannot POST a second
 * listing next to the run that reclaimed the target (review 2026-10-27).
 */
export async function setTargetCreationStarted(
  database: Database,
  claim: PublicationClaim,
  started: boolean,
): Promise<void> {
  const rows = await database
    .update(listingTargets)
    .set({ creationStartedAt: started ? new Date() : null })
    .where(
      and(
        eq(listingTargets.id, claim.listingTargetId),
        eq(listingTargets.attempts, claim.attempts),
        eq(listingTargets.status, "publishing"),
        started ? eq(listingTargets.pauseRequested, false) : undefined,
      ),
    )
    .returning({ id: listingTargets.id });
  if (rows.length !== 1) throw conflictError("A publicação não está mais em processamento");
}
