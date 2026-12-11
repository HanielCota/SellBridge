import {
  getSupplierApprovalState,
  isSupplierActive,
  removeSupplierProduct,
  reserveShortItems,
  submitSupplierPanelProduct,
} from "@sellbridge/database/repositories";
import { isAppError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { AdminSupplierProductBatch } from "@sellbridge/shared/schemas";
import { database } from "@/lib/server/database";
import { requestStockSync } from "@/lib/server/stock-sync";

/** One product the batch left as it was, with the reason the team reads beside its name. */
export interface RefusedProduct {
  productId: string;
  reason: string;
}

export interface ProductBatchOutcome {
  done: string[];
  refused: RefusedProduct[];
  synchronizationQueued: boolean;
}

const UNEXPECTED_ITEM_FAILURE = "Não deu para salvar este produto agora. Tente de novo.";

export const SUPPLIER_CLOSED_TO_PUBLISHING =
  "Este fornecedor está desligado ou teve o cadastro recusado: ative o fornecedor antes de publicar os produtos dele.";

/**
 * Runs one write per product, one after the other: a refusal (a draft still missing something,
 * a product sold meanwhile) keeps its reason and never stops the rest of the batch.
 */
async function eachProduct(
  productIds: readonly string[],
  write: (productId: string) => Promise<unknown>,
): Promise<Pick<ProductBatchOutcome, "done" | "refused">> {
  const done: string[] = [];
  const refused: RefusedProduct[] = [];
  for (const productId of productIds) {
    try {
      await write(productId);
      done.push(productId);
    } catch (error) {
      if (isAppError(error)) {
        refused.push({ productId, reason: error.message });
        continue;
      }
      logger.error("admin_catalog.batch_item_failed", { productId, error });
      refused.push({ productId, reason: UNEXPECTED_ITEM_FAILURE });
    }
  }
  return { done, refused };
}

/** A switched-off or refused supplier adds nothing to the catalog, from the panel or the team. */
async function assertSupplierTakesProducts(supplierId: string): Promise<void> {
  const [active, approval] = await Promise.all([
    isSupplierActive(database, supplierId),
    getSupplierApprovalState(database, supplierId),
  ]);
  if (active && approval.status !== "refused") {
    return;
  }
  throw validationError(SUPPLIER_CLOSED_TO_PUBLISHING);
}

/**
 * The team publishes a supplier's drafts with the supplier's own "Publicar": the same checks, so
 * a draft still missing something stays a draft and says what is missing.
 */
export async function publishSupplierDrafts(
  batch: AdminSupplierProductBatch,
): Promise<ProductBatchOutcome> {
  await assertSupplierTakesProducts(batch.supplierId);
  const outcome = await eachProduct(
    batch.productIds,
    async (productId) =>
      await submitSupplierPanelProduct(database, { supplierId: batch.supplierId, productId }),
  );
  if (outcome.done.length === 0) {
    return { ...outcome, synchronizationQueued: true };
  }
  try {
    await reserveShortItems(database, outcome.done);
  } catch (error) {
    logger.error("admin.short_reservation_failed", { productIds: outcome.done.length, error });
  }
  return {
    ...outcome,
    synchronizationQueued: await requestStockSync("admin.catalog_sync_deferred"),
  };
}

export interface RemovalBatchOutcome extends ProductBatchOutcome {
  /** Gone for good: nobody listed or sold them. */
  deleted: string[];
  /** Kept off sale and out of the lists, for the orders and listings that point to them. */
  hidden: string[];
  pausedTargets: number;
}

/**
 * The team's "Excluir" on several products: each one nobody listed or sold is deleted for good,
 * each one a reseller listed or sold is hidden and its live listings paused. Allowed whatever
 * the supplier's state: taking products out never puts anything on sale.
 */
export async function removeSupplierProducts(
  batch: AdminSupplierProductBatch,
): Promise<RemovalBatchOutcome> {
  const deleted: string[] = [];
  const hidden: string[] = [];
  let pausedTargets = 0;
  const outcome = await eachProduct(batch.productIds, async (productId) => {
    const result = await removeSupplierProduct(database, {
      supplierId: batch.supplierId,
      productId,
    });
    pausedTargets += result.pausedTargets;
    if (result.outcome === "deleted") {
      deleted.push(productId);
      return;
    }
    hidden.push(productId);
  });
  const synchronizationQueued =
    pausedTargets === 0 ? true : await requestStockSync("admin.catalog_sync_deferred");
  return { ...outcome, deleted, hidden, pausedTargets, synchronizationQueued };
}
