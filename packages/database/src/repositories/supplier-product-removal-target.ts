import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { toPaginated, type Pagination } from "@sellbridge/shared/schemas";
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  inArray,
  isNull,
  max,
  min,
  sql,
} from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  listings,
  listingTargets,
  orderItems,
  orders,
  productModels,
  supplierProducts,
} from "../schema/index.ts";
import { pauseUnsellableListings } from "./admin-suppliers.ts";
import { neverListedNorSold } from "./supplier-panel-catalog.ts";
import {
  lockSupplierRow,
  PRODUCT_ALREADY_REMOVED_MESSAGE,
  removeSupplierProduct,
} from "./supplier-product-removal.ts";
import { isRemoved } from "./sql/removed-products.ts";

/** What the supplier deletes from its panel: a product of its own, or a whole colour and size grid. */
export type SupplierRemovalTarget =
  { supplierId: string; productId: string } | { supplierId: string; modelId: string };

/** Orders a reseller still has to get shipped: paid or awaiting payment. */
const OPEN_ORDER_STATUSES: readonly (typeof orders.$inferSelect)["status"][] = ["pending", "paid"];

const TARGET_NOT_FOUND_MESSAGE =
  "Produto não encontrado neste fornecedor. Atualize a lista de produtos e abra de novo.";

function targetCondition(target: SupplierRemovalTarget) {
  const own = eq(supplierProducts.supplierId, target.supplierId);
  if ("modelId" in target) {
    return and(own, eq(supplierProducts.modelId, target.modelId));
  }
  return and(own, eq(supplierProducts.id, target.productId), isNull(supplierProducts.modelId));
}

/**
 * What deleting the target would touch, for the confirmation to spell out: the resellers' live
 * listings that pause, the orders still to ship, and whether the product goes for good (nobody
 * ever listed or sold it) or is kept, hidden, for those listings and orders.
 *
 * @throws {AppError} NOT_FOUND when the target is not this supplier's or was already deleted.
 */
export async function loadSupplierRemovalImpact(database: Database, target: SupplierRemovalTarget) {
  const products = await database
    .select({
      id: supplierProducts.id,
      removedAt: supplierProducts.removedAt,
      forGood: sql<boolean>`${neverListedNorSold}`,
    })
    .from(supplierProducts)
    .where(targetCondition(target));
  const visible = products.filter((product) => product.removedAt === null);
  if (visible.length === 0) {
    throw notFoundError(TARGET_NOT_FOUND_MESSAGE);
  }
  const productIds = visible.map((product) => product.id);
  const [live] = await database
    .select({ listings: count(), resellers: countDistinct(listingTargets.tenantId) })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .where(
      and(inArray(listings.supplierProductId, productIds), eq(listingTargets.status, "published")),
    );
  const [open] = await database
    .select({ orders: countDistinct(orderItems.orderId) })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(
      and(
        inArray(orderItems.supplierProductId, productIds),
        inArray(orders.status, [...OPEN_ORDER_STATUSES]),
      ),
    );
  return {
    liveListings: live?.listings ?? 0,
    resellers: live?.resellers ?? 0,
    openOrders: open?.orders ?? 0,
    forGood: products.every((product) => product.forGood),
  };
}

export type SupplierRemovalImpact = Awaited<ReturnType<typeof loadSupplierRemovalImpact>>;

/** Locks every combination before deciding whether deleting the grid would erase history. */
async function removeSupplierModel(
  database: Database,
  target: { supplierId: string; modelId: string },
  now: Date,
): Promise<{ kept: boolean; pausedTargets: number }> {
  return await database.transaction(async (transaction) => {
    await lockSupplierRow(transaction, target.supplierId);
    const condition = targetCondition(target);
    const stored = await transaction
      .select({ id: supplierProducts.id, removedAt: supplierProducts.removedAt })
      .from(supplierProducts)
      .where(condition)
      .orderBy(asc(supplierProducts.id))
      .for("update");
    if (stored.length === 0) {
      throw notFoundError(TARGET_NOT_FOUND_MESSAGE);
    }
    const visibleIds = stored.filter((row) => row.removedAt === null).map((row) => row.id);
    if (visibleIds.length === 0) {
      throw conflictError(PRODUCT_ALREADY_REMOVED_MESSAGE);
    }
    // Read history after obtaining the locks, including writes that committed while we waited.
    const [used] = await transaction
      .select({ id: supplierProducts.id })
      .from(supplierProducts)
      .where(and(condition, sql`not (${neverListedNorSold})`))
      .limit(1);
    if (used === undefined) {
      await transaction.delete(supplierProducts).where(condition);
      await transaction
        .delete(productModels)
        .where(
          and(
            eq(productModels.id, target.modelId),
            eq(productModels.supplierId, target.supplierId),
          ),
        );
      return { kept: false, pausedTargets: 0 };
    }
    await transaction
      .update(supplierProducts)
      .set({ active: false, removedAt: now })
      .where(inArray(supplierProducts.id, visibleIds));
    return {
      kept: true,
      pausedTargets: await pauseUnsellableListings(transaction, target.supplierId, visibleIds),
    };
  });
}

/**
 * The supplier's "Excluir": a product nobody listed or sold goes for good; anything else is
 * hidden and its live listings paused, and `restoreSupplierRemoval` brings it back.
 *
 * @returns Whether it was kept (and can be restored) and how many live listings were paused.
 * @throws {AppError} NOT_FOUND when the product is not this supplier's; CONFLICT when it was
 * already deleted.
 */
export async function removeSupplierTarget(
  database: Database,
  target: SupplierRemovalTarget,
  now: Date = new Date(),
): Promise<{ kept: boolean; pausedTargets: number }> {
  if ("productId" in target) {
    const result = await removeSupplierProduct(database, target, now, { standaloneOnly: true });
    return { kept: result.outcome === "hidden", pausedTargets: result.pausedTargets };
  }
  return await removeSupplierModel(database, target, now);
}

/**
 * Brings a deleted product (or every deleted combination of a grid) back to the supplier's list,
 * still off sale: the supplier switches it on, and each reseller resumes its own listings.
 *
 * @throws {AppError} NOT_FOUND when nothing of the target is among the deleted.
 */
export async function restoreSupplierRemoval(
  database: Database,
  target: SupplierRemovalTarget,
): Promise<void> {
  const restored = await database
    .update(supplierProducts)
    .set({ active: false, removedAt: null })
    .where(and(targetCondition(target), isRemoved()))
    .returning({ id: supplierProducts.id });
  if (restored.length === 0) {
    throw notFoundError("Este produto não está entre os excluídos. Atualize a lista de produtos.");
  }
}

/**
 * The supplier's "Excluídos", most recently deleted first: a grid shows once, with how many of
 * its combinations were kept.
 */
export async function listSupplierRemovedGroups(
  database: Database,
  supplierId: string,
  pagination: Pagination,
) {
  const condition = and(eq(supplierProducts.supplierId, supplierId), isRemoved());
  const groupKey = sql<string>`coalesce(${supplierProducts.modelId}, ${supplierProducts.id})`;
  const [result] = await database
    .select({ value: countDistinct(groupKey) })
    .from(supplierProducts)
    .where(condition);
  const total = result?.value ?? 0;
  const page = Math.min(pagination.page, Math.max(1, Math.ceil(total / pagination.pageSize)));
  const removedAt = max(supplierProducts.removedAt);
  const rows = await database
    .select({
      key: groupKey,
      modelId: supplierProducts.modelId,
      productId: sql<string>`min(${supplierProducts.id}::text)`,
      title: sql<string>`coalesce(min(${productModels.title}), min(${supplierProducts.title}))`,
      sku: min(supplierProducts.sku),
      combinations: count(),
      removedAt,
    })
    .from(supplierProducts)
    .leftJoin(productModels, eq(productModels.id, supplierProducts.modelId))
    .where(condition)
    .groupBy(groupKey, supplierProducts.modelId)
    .orderBy(desc(removedAt), groupKey)
    .limit(pagination.pageSize)
    .offset((page - 1) * pagination.pageSize);
  const items = rows.map((row) => ({
    key: row.key,
    modelId: row.modelId,
    productId: row.productId,
    title: row.title,
    sku: row.sku ?? "",
    combinations: row.combinations,
    removedAt: row.removedAt,
  }));
  return toPaginated(items, total, { ...pagination, page });
}
