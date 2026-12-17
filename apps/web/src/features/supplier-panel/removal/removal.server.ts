import {
  deleteUnsoldProductModel,
  listSupplierRemovedGroups,
  loadSupplierRemovalImpact,
  removeSupplierTarget,
  restoreSupplierRemoval,
  type SupplierRemovalTarget,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import type { Pagination } from "@sellbridge/shared/schemas";
import { database } from "@/lib/server/database";
import { requestStockSync } from "@/lib/server/stock-sync";
import { panelWrite } from "../catalog/catalog.server";

export async function loadRemovalImpact(target: SupplierRemovalTarget) {
  return await loadSupplierRemovalImpact(database, target);
}

/** A grid nobody listed or sold goes for good with its model, like the grid's own delete. */
async function removeTarget(target: SupplierRemovalTarget) {
  if ("modelId" in target) {
    const impact = await loadSupplierRemovalImpact(database, target);
    if (impact.forGood) {
      await deleteUnsoldProductModel(database, target);
      return { kept: false, pausedTargets: 0 };
    }
  }
  return await removeSupplierTarget(database, target);
}

/**
 * Deletes or hides the target; the paused listings reach the marketplaces through the stock
 * sync, and each reseller sees "Anúncio pausado" in the bell until it acts.
 */
export async function writeRemoval(target: SupplierRemovalTarget) {
  const result = await panelWrite(
    "supplier_panel.removal_failed",
    async () => await removeTarget(target),
  );
  // The catalog audit records team actions only, so the supplier's delete is traced here.
  logger.info("supplier_panel.product_removed", { ...target, ...result });
  if (result.pausedTargets > 0) {
    await requestStockSync("supplier_panel.catalog_sync_deferred");
  }
  return result;
}

export async function writeRemovalRestore(target: SupplierRemovalTarget) {
  await panelWrite(
    "supplier_panel.restore_failed",
    async () => await restoreSupplierRemoval(database, target),
  );
  logger.info("supplier_panel.product_restored", target);
}

export async function loadRemovedGroups(input: Pagination & { supplierId: string }) {
  return await listSupplierRemovedGroups(database, input.supplierId, input);
}
