import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { toPaginated, type Pagination } from "@sellbridge/shared/schemas";
import { and, count, countDistinct, desc, eq, inArray, max, min, sql } from "drizzle-orm";
import type { Database, DatabaseExecutor } from "../client.ts";
import {
  listings,
  listingTargets,
  orderItems,
  orders,
  productModels,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import { pauseUnsellableListings } from "./admin-suppliers.ts";
import { neverListedNorSold } from "./supplier-panel-catalog.ts";
import {
  PRODUCT_ALREADY_REMOVED_MESSAGE,
  removeSupplierProduct,
} from "./supplier-product-removal.ts";
import { isRemoved, notRemoved } from "./sql/removed-products.ts";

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
  return and(own, eq(supplierProducts.id, target.productId));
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
    .select({ id: supplierProducts.id, forGood: sql<boolean>`${neverListedNorSold}` })
    .from(supplierProducts)
    .where(and(targetCondition(target), notRemoved()));
  if (products.length === 0) {
    throw notFoundError(TARGET_NOT_FOUND_MESSAGE);
  }
  const productIds = products.map((product) => product.id);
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

async function lockSupplier(transaction: DatabaseExecutor, supplierId: string): Promise<void> {
  const [supplier] = await transaction
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(eq(suppliers.id, supplierId))
    .for("update");
  if (supplier === undefined) {
    throw notFoundError("Fornecedor não encontrado. Atualize a página e tente de novo.");
  }
}

/**
 * Hides every combination of a grid a reseller listed or sold: off sale, out of every list, live
 * listings paused; orders and listings keep pointing to them. A grid nobody listed or sold is
 * deleted for good by the grid's own delete instead.
 */
async function hideSupplierModel(
  database: Database,
  target: { supplierId: string; modelId: string },
  now: Date,
): Promise<number> {
  return await database.transaction(async (transaction) => {
    await lockSupplier(transaction, target.supplierId);
    const hidden = await transaction
      .update(supplierProducts)
      .set({ active: false, removedAt: now })
      .where(and(targetCondition(target), notRemoved()))
      .returning({ id: supplierProducts.id });
    if (hidden.length === 0) {
      throw conflictError(PRODUCT_ALREADY_REMOVED_MESSAGE);
    }
    return await pauseUnsellableListings(transaction, target.supplierId);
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
    const result = await removeSupplierProduct(database, target, now);
    return { kept: result.outcome === "hidden", pausedTargets: result.pausedTargets };
  }
  return { kept: true, pausedTargets: await hideSupplierModel(database, target, now) };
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
    .set({ removedAt: null })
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
