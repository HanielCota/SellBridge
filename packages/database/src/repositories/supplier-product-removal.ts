import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import type { CatalogProductRef } from "@sellbridge/shared/supplier-panel-catalog-schemas";
import { and, asc, count, desc, eq } from "drizzle-orm";
import type { Database, DatabaseExecutor } from "../client.ts";
import { supplierProducts, suppliers } from "../schema/index.ts";
import { toPaginated, type Pagination } from "@sellbridge/shared/schemas";
import { pauseUnsellableListings } from "./admin-suppliers.ts";
import { neverListedNorSold } from "./supplier-panel-catalog.ts";
import { isRemoved } from "./sql/removed-products.ts";

/**
 * "deleted": nobody listed or sold it, so the row is gone for good. "hidden": a reseller listed or
 * sold it, so it leaves every list, stays off sale and keeps its orders and listings.
 */
export type ProductRemovalOutcome = "deleted" | "hidden";

export const PRODUCT_ALREADY_REMOVED_MESSAGE =
  "Este produto já foi excluído. Atualize a lista de produtos.";

const PRODUCT_NOT_REMOVED_MESSAGE =
  "Este produto não está entre os excluídos. Atualize a lista de produtos.";

export async function lockSupplierRow(
  transaction: DatabaseExecutor,
  supplierId: string,
): Promise<void> {
  const [supplier] = await transaction
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(eq(suppliers.id, supplierId))
    .for("update");
  if (supplier === undefined) {
    throw notFoundError("Fornecedor não encontrado. Atualize a página e tente de novo.");
  }
}

async function lockStoredProduct(transaction: DatabaseExecutor, ref: CatalogProductRef) {
  const [product] = await transaction
    .select({
      id: supplierProducts.id,
      modelId: supplierProducts.modelId,
      removedAt: supplierProducts.removedAt,
    })
    .from(supplierProducts)
    .where(
      and(eq(supplierProducts.id, ref.productId), eq(supplierProducts.supplierId, ref.supplierId)),
    )
    .for("update");
  if (product === undefined) {
    throw notFoundError(
      "Produto não encontrado neste fornecedor. Atualize a lista de produtos e abra de novo.",
    );
  }
  return product;
}

/**
 * The team's "Excluir": a product nobody listed or sold is deleted for good; one a reseller
 * listed or sold goes off sale, leaves every list and pauses its live listings, while its orders
 * and listings keep pointing to it. The hidden one comes back with `restoreSupplierProduct`.
 *
 * @returns What happened and how many live listings were paused.
 * @throws {AppError} NOT_FOUND when the product is not this supplier's; CONFLICT when it was
 * already deleted.
 */
export async function removeSupplierProduct(
  database: Database,
  ref: CatalogProductRef,
  now: Date = new Date(),
  options?: { standaloneOnly: boolean },
): Promise<{ outcome: ProductRemovalOutcome; pausedTargets: number }> {
  return await database.transaction(async (transaction) => {
    await lockSupplierRow(transaction, ref.supplierId);
    const stored = await lockStoredProduct(transaction, ref);
    if (options?.standaloneOnly && stored.modelId !== null) {
      throw notFoundError("Para excluir este produto, selecione a grade inteira.");
    }
    if (stored.removedAt !== null) {
      throw conflictError(PRODUCT_ALREADY_REMOVED_MESSAGE);
    }
    const deleted = await transaction
      .delete(supplierProducts)
      .where(and(eq(supplierProducts.id, stored.id), neverListedNorSold))
      .returning({ id: supplierProducts.id });
    if (deleted.length > 0) {
      return { outcome: "deleted" as const, pausedTargets: 0 };
    }
    await transaction
      .update(supplierProducts)
      .set({ active: false, removedAt: now })
      .where(eq(supplierProducts.id, stored.id));
    return {
      outcome: "hidden" as const,
      pausedTargets: await pauseUnsellableListings(
        transaction,
        ref.supplierId,
        options?.standaloneOnly ? [stored.id] : undefined,
      ),
    };
  });
}

/**
 * Brings a hidden product back to the supplier's lists, still off sale: the team (or the
 * supplier) switches it on when it can be sold again, and each reseller resumes its own listings.
 *
 * @throws {AppError} NOT_FOUND when the product is not this supplier's or is not deleted.
 */
export async function restoreSupplierProduct(
  database: Database,
  ref: CatalogProductRef,
): Promise<void> {
  await database.transaction(async (transaction) => {
    const stored = await lockStoredProduct(transaction, ref);
    if (stored.removedAt === null) {
      throw notFoundError(PRODUCT_NOT_REMOVED_MESSAGE);
    }
    await transaction
      .update(supplierProducts)
      .set({ removedAt: null })
      .where(eq(supplierProducts.id, stored.id));
  });
}

/** The supplier's hidden products, most recently deleted first, for the team's "Excluídos". */
export async function listRemovedSupplierProducts(
  database: Database,
  supplierId: string,
  pagination: Pagination,
) {
  const condition = and(eq(supplierProducts.supplierId, supplierId), isRemoved());
  const [result] = await database
    .select({ value: count() })
    .from(supplierProducts)
    .where(condition);
  const total = result?.value ?? 0;
  const page = Math.min(pagination.page, Math.max(1, Math.ceil(total / pagination.pageSize)));
  const items = await database
    .select({
      id: supplierProducts.id,
      sku: supplierProducts.sku,
      title: supplierProducts.title,
      removedAt: supplierProducts.removedAt,
    })
    .from(supplierProducts)
    .where(condition)
    .orderBy(desc(supplierProducts.removedAt), asc(supplierProducts.id))
    .limit(pagination.pageSize)
    .offset((page - 1) * pagination.pageSize);
  return toPaginated(items, total, { ...pagination, page });
}
