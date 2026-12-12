import { remoteRemovalRefusal } from "@sellbridge/shared/listing-removal";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { LISTING_REMOVAL_UNDO_WINDOW_IN_MS } from "@sellbridge/shared/schemas";
import { and, count, eq, gt, inArray, isNotNull, isNull, lte, notInArray, or } from "drizzle-orm";
import type { Database, DatabaseExecutor } from "../client.ts";
import { listings, listingTargets, orderItems, orders, storeConnections } from "../schema/index.ts";

/** Orders still on their way to the buyer: deleting their publication would cut their link. */
const UNDELIVERED_ORDER_STATUSES = ["pending", "paid", "shipped"] as const;

export const OPEN_ORDER_REFUSAL =
  "Esta publicação tem venda que o comprador ainda não recebeu. Exclua depois que a venda for entregue.";
export const CREATION_IN_DOUBT_REFUSAL =
  "O SellBridge ainda está conferindo se este anúncio chegou à loja. Tente excluir de novo em alguns minutos.";
export const SHARED_SHOPEE_ITEM_REFUSAL =
  "Este anúncio tem outras cores na Shopee. Para excluir, selecione o anúncio inteiro, com todas as cores.";
export const BLOCKED_SHOPEE_ITEM_REFUSAL =
  "Uma das cores deste anúncio não pode ser excluída. Resolva o impedimento antes de tentar de novo.";
const REMOVAL_ALREADY_REQUESTED =
  "A exclusão desta publicação já foi solicitada. Aguarde a atualização da lista.";
const UNDO_TOO_LATE =
  "A exclusão já foi enviada para a loja e não dá mais para desfazer. Atualize a lista de publicações.";

export interface RefusedListingRemoval {
  listingId: string;
  reason: string;
}

export interface ListingRemovalRequest {
  /** Listings now waiting to be deleted (still undoable for a few seconds). */
  requested: string[];
  refused: RefusedListingRemoval[];
}

interface TargetRow {
  marketplace: typeof storeConnections.$inferSelect.marketplace;
  id: string;
  listingId: string;
  status: string;
  externalId: string | null;
  creationStartedAt: Date | null;
  shopeeGroupId: string | null;
  removalRequestedAt: Date | null;
}

async function lockTenantListings(
  executor: DatabaseExecutor,
  tenantId: string,
  listingIds: readonly string[],
): Promise<void> {
  const locked = await executor
    .select({ id: listings.id })
    .from(listings)
    .where(and(eq(listings.tenantId, tenantId), inArray(listings.id, [...listingIds])))
    .for("update");
  if (locked.length !== new Set(listingIds).size) {
    throw notFoundError("Publicação não encontrada. Atualize a lista de publicações.");
  }
}

/** Listings among `listingIds` with an order the buyer has not received yet. */
export async function listingsWithOpenOrders(
  executor: DatabaseExecutor,
  tenantId: string,
  listingIds: readonly string[],
): Promise<Set<string>> {
  const rows = await executor
    .selectDistinct({ listingId: listingTargets.listingId })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(listingTargets, eq(listingTargets.id, orderItems.listingTargetId))
    .where(
      and(
        eq(orderItems.tenantId, tenantId),
        inArray(listingTargets.listingId, [...listingIds]),
        inArray(orders.status, [...UNDELIVERED_ORDER_STATUSES]),
      ),
    );
  return new Set(rows.map((row) => row.listingId));
}

/** A target whose item creation may have reached the marketplace without its id coming back. */
function isCreationInDoubt(target: TargetRow): boolean {
  if (target.status === "publishing") {
    return true;
  }
  return target.creationStartedAt !== null && target.externalId === null;
}

/** Shopee groups (one item, one colour per listing) that also hold listings not asked for. */
async function groupsSharedOutside(
  executor: DatabaseExecutor,
  tenantId: string,
  targets: readonly TargetRow[],
  listingIds: readonly string[],
): Promise<Set<string>> {
  const groupIds = [...new Set(targets.flatMap((target) => target.shopeeGroupId ?? []))];
  if (groupIds.length === 0) {
    return new Set();
  }
  const rows = await executor
    .selectDistinct({ groupId: listingTargets.shopeeGroupId })
    .from(listingTargets)
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        inArray(listingTargets.shopeeGroupId, groupIds),
        notInArray(listingTargets.listingId, [...listingIds]),
      ),
    );
  return new Set(rows.flatMap((row) => row.groupId ?? []));
}

async function refusalsFor(
  executor: DatabaseExecutor,
  tenantId: string,
  listingIds: readonly string[],
  targets: readonly TargetRow[],
): Promise<Map<string, string>> {
  const [withOrders, sharedGroups] = await Promise.all([
    listingsWithOpenOrders(executor, tenantId, listingIds),
    groupsSharedOutside(executor, tenantId, targets, listingIds),
  ]);
  const refusals = new Map<string, string>();
  for (const target of targets) {
    const unsupported = remoteRemovalRefusal(target.marketplace);
    if (target.externalId !== null && unsupported !== null) {
      refusals.set(target.listingId, unsupported);
    }
    if (target.shopeeGroupId !== null && sharedGroups.has(target.shopeeGroupId)) {
      refusals.set(target.listingId, SHARED_SHOPEE_ITEM_REFUSAL);
    }
    if (isCreationInDoubt(target)) {
      refusals.set(target.listingId, CREATION_IN_DOUBT_REFUSAL);
    }
    if (target.removalRequestedAt !== null) {
      refusals.set(target.listingId, REMOVAL_ALREADY_REQUESTED);
    }
  }
  for (const listingId of withOrders) {
    refusals.set(listingId, OPEN_ORDER_REFUSAL);
  }
  // A listing can be part of more than one group. Carry refusals across all linked colours.
  const listingsByGroup = new Map<string, string[]>();
  for (const { shopeeGroupId, listingId } of targets) {
    if (shopeeGroupId === null) {
      continue;
    }
    const members = listingsByGroup.get(shopeeGroupId) ?? [];
    members.push(listingId);
    listingsByGroup.set(shopeeGroupId, members);
  }
  let previousSize: number;
  do {
    previousSize = refusals.size;
    for (const members of listingsByGroup.values()) {
      if (!members.some((id) => refusals.has(id))) {
        continue;
      }
      for (const memberId of members.filter((id) => !refusals.has(id))) {
        refusals.set(memberId, BLOCKED_SHOPEE_ITEM_REFUSAL);
      }
    }
  } while (refusals.size > previousSize);
  return refusals;
}

/**
 * Asks to delete publications in every store they are in. Each listing is refused alone, with the
 * reason in the reseller's words, while an order is not delivered yet, while its item creation is
 * still unconfirmed, or when its Shopee item also carries colours not asked for. The others wait
 * `LISTING_REMOVAL_UNDO_WINDOW_IN_MS` before the worker ends them on the marketplace.
 *
 * @throws {AppError} NOT_FOUND when any listing is not the tenant's.
 */
export async function requestListingRemoval(
  database: Database,
  tenantId: string,
  listingIds: readonly string[],
  now: Date = new Date(),
): Promise<ListingRemovalRequest> {
  return database.transaction(async (transaction) => {
    await lockTenantListings(transaction, tenantId, listingIds);
    const targets = await transaction
      .select({
        marketplace: storeConnections.marketplace,
        id: listingTargets.id,
        listingId: listingTargets.listingId,
        status: listingTargets.status,
        externalId: listingTargets.externalId,
        creationStartedAt: listingTargets.creationStartedAt,
        shopeeGroupId: listingTargets.shopeeGroupId,
        removalRequestedAt: listingTargets.removalRequestedAt,
      })
      .from(listingTargets)
      .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
      .where(
        and(
          eq(listingTargets.tenantId, tenantId),
          eq(storeConnections.tenantId, tenantId),
          inArray(listingTargets.listingId, [...listingIds]),
        ),
      )
      .for("update", { of: listingTargets });
    const refusals = await refusalsFor(transaction, tenantId, listingIds, targets);
    const requested = [...new Set(listingIds)].filter((listingId) => !refusals.has(listingId));
    if (requested.length > 0) {
      await transaction
        .update(listingTargets)
        .set({ removalRequestedAt: now, removalError: null })
        .where(
          and(eq(listingTargets.tenantId, tenantId), inArray(listingTargets.listingId, requested)),
        );
    }
    return {
      requested,
      refused: [...refusals].map(([listingId, reason]) => ({ listingId, reason })),
    };
  });
}

/**
 * Undoes a deletion that has not reached the marketplace yet. Returns the listings kept.
 *
 * @throws {AppError} CONFLICT when the undo window passed for every listing asked.
 */
export async function cancelListingRemoval(
  database: Database,
  tenantId: string,
  listingIds: readonly string[],
  { now = new Date(), requestedAt }: { now?: Date; requestedAt?: Date } = {},
): Promise<string[]> {
  const undoableSince = new Date(now.getTime() - LISTING_REMOVAL_UNDO_WINDOW_IN_MS);
  const kept = await database
    .update(listingTargets)
    .set({ removalRequestedAt: null })
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        inArray(listingTargets.listingId, [...listingIds]),
        gt(listingTargets.removalRequestedAt, undoableSince),
        requestedAt === undefined ? undefined : eq(listingTargets.removalRequestedAt, requestedAt),
      ),
    )
    .returning({ listingId: listingTargets.listingId });
  if (kept.length === 0 && requestedAt === undefined) {
    throw conflictError(UNDO_TOO_LATE);
  }
  return [...new Set(kept.map((row) => row.listingId))];
}

export interface TargetDueForRemoval {
  targetId: string;
  listingId: string;
  tenantId: string;
  title: string;
  externalId: string | null;
  shopeeGroupId: string | null;
  removalRequestedAt: Date;
  store: {
    id: string;
    marketplace: (typeof storeConnections.$inferSelect)["marketplace"];
    externalShopId: string;
    accessTokenEnc: string | null;
  };
}

/** Find deletion requests left in the database after a web or Redis interruption. */
export function findStaleListingRemovals(database: DatabaseExecutor, before: Date) {
  return database
    .selectDistinct({
      tenantId: listingTargets.tenantId,
      listingId: listingTargets.listingId,
      requestedAt: listingTargets.removalRequestedAt,
    })
    .from(listingTargets)
    .where(
      and(
        isNotNull(listingTargets.removalRequestedAt),
        lte(listingTargets.removalRequestedAt, before),
      ),
    )
    .orderBy(listingTargets.removalRequestedAt, listingTargets.listingId)
    .limit(100);
}

/** Targets of a listing whose undo window has passed, with what ending them needs. */
export async function targetsDueForRemoval(
  database: DatabaseExecutor,
  tenantId: string,
  listingId: string,
  now: Date = new Date(),
): Promise<TargetDueForRemoval[]> {
  const dueBefore = new Date(now.getTime() - LISTING_REMOVAL_UNDO_WINDOW_IN_MS);
  const rows = await database
    .select({
      targetId: listingTargets.id,
      listingId: listingTargets.listingId,
      tenantId: listingTargets.tenantId,
      title: listings.title,
      externalId: listingTargets.externalId,
      shopeeGroupId: listingTargets.shopeeGroupId,
      removalRequestedAt: listingTargets.removalRequestedAt,
      storeId: storeConnections.id,
      marketplace: storeConnections.marketplace,
      externalShopId: storeConnections.externalShopId,
      accessTokenEnc: storeConnections.accessTokenEnc,
    })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(
      and(
        eq(listingTargets.listingId, listingId),
        eq(listingTargets.tenantId, tenantId),
        isNotNull(listingTargets.removalRequestedAt),
        lte(listingTargets.removalRequestedAt, dueBefore),
      ),
    );
  return rows.flatMap((row) =>
    row.removalRequestedAt === null
      ? []
      : [
          {
            targetId: row.targetId,
            listingId: row.listingId,
            tenantId: row.tenantId,
            title: row.title,
            externalId: row.externalId,
            shopeeGroupId: row.shopeeGroupId,
            removalRequestedAt: row.removalRequestedAt,
            store: {
              id: row.storeId,
              marketplace: row.marketplace,
              externalShopId: row.externalShopId,
              accessTokenEnc: row.accessTokenEnc,
            },
          },
        ],
  );
}

/** Recheck all colours immediately before deleting their shared marketplace item. */
export async function shopeeGroupRemovalRefusal(
  database: DatabaseExecutor,
  target: TargetDueForRemoval,
): Promise<string | null> {
  if (target.shopeeGroupId === null) {
    return null;
  }
  const members = await database
    .select({
      listingId: listingTargets.listingId,
      removalRequestedAt: listingTargets.removalRequestedAt,
    })
    .from(listingTargets)
    .where(
      and(
        eq(listingTargets.tenantId, target.tenantId),
        eq(listingTargets.storeConnectionId, target.store.id),
        eq(listingTargets.shopeeGroupId, target.shopeeGroupId),
      ),
    );
  if (
    members.some((row) => row.removalRequestedAt?.getTime() !== target.removalRequestedAt.getTime())
  ) {
    return BLOCKED_SHOPEE_ITEM_REFUSAL;
  }
  const withOrders = await listingsWithOpenOrders(
    database,
    target.tenantId,
    members.map((row) => row.listingId),
  );
  return withOrders.size > 0 ? OPEN_ORDER_REFUSAL : null;
}

/**
 * Removes a target whose item is gone from the marketplace, and the listing when no store is left.
 * Orders it already had keep their history (their link to the target is cleared).
 */
export async function finishTargetRemoval(
  database: Database,
  target: Pick<TargetDueForRemoval, "targetId" | "listingId">,
): Promise<{ listingRemoved: boolean }> {
  return database.transaction(async (transaction) => {
    const removed = await transaction
      .delete(listingTargets)
      .where(
        and(eq(listingTargets.id, target.targetId), isNotNull(listingTargets.removalRequestedAt)),
      )
      .returning({ id: listingTargets.id });
    if (removed.length === 0) {
      return { listingRemoved: false };
    }
    const [remaining] = await transaction
      .select({ total: count() })
      .from(listingTargets)
      .where(eq(listingTargets.listingId, target.listingId));
    if ((remaining?.total ?? 0) > 0) {
      return { listingRemoved: false };
    }
    await transaction.delete(listings).where(eq(listings.id, target.listingId));
    return { listingRemoved: true };
  });
}

/**
 * The marketplace refused to delete: the publication stays, paused (zero stock), with the reason
 * the reseller reads on its card. A target that was not live keeps its status.
 */
export async function refuseTargetRemoval(
  database: Database,
  targetId: string,
  reason: string,
  { pause = true }: { pause?: boolean } = {},
): Promise<void> {
  await database.transaction(async (transaction) => {
    await transaction
      .update(listingTargets)
      .set({ removalRequestedAt: null, removalError: reason })
      .where(eq(listingTargets.id, targetId));
    if (!pause) {
      return;
    }
    await transaction
      .update(listingTargets)
      .set({ status: "paused", pauseRequested: true, pauseReason: "removal_refused" })
      .where(
        and(
          eq(listingTargets.id, targetId),
          or(eq(listingTargets.status, "published"), eq(listingTargets.status, "paused")),
          isNull(listingTargets.removalRequestedAt),
        ),
      );
  });
}
