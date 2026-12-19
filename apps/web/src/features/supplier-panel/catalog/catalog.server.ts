import { findSupplierNiche } from "@sellbridge/database/repositories/suppliers";
import { loadProductCategories } from "@/lib/server/reference-data";
import {
  approveSupplierPanelProduct,
  deleteUnsoldSupplierPanelProduct,
  findSupplierProductCosts,
  getSupplierPanelProduct,
  listSupplierPanelProducts,
  productsWithRaisedCost,
  rejectSupplierPanelProduct,
  reserveShortItems,
  getSupplierTaxDefaults,
  saveSupplierPanelDraft,
  setAdminSupplierProductActive,
  submitSupplierPanelProduct,
} from "@sellbridge/database/repositories";
import { AppError, hasErrorCode, isAppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type {
  CatalogListSearch,
  CatalogProductRef,
  CatalogRejectInput,
  CatalogSaveDraftInput,
  CatalogSetActiveInput,
} from "@sellbridge/shared/supplier-panel-catalog-schemas";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { requestStockSync } from "@/lib/server/stock-sync";
import {
  costRiseLoss,
  pauseListingsLosingMoneyAfterCostChange,
} from "@/features/listings/listing-loss-pause.server";

/** The list, and whether the grid tools (grouping products into a grid) are on. */
export async function loadPanelProducts(input: CatalogListSearch & { supplierId: string }) {
  return {
    ...(await listSupplierPanelProducts(database, input)),
    productGridEnabled: environment.PRODUCT_GRID_ENABLED,
  };
}

/**
 * The product being edited (or none for a new one), the categories to choose from and the
 * brand's niche, the category a new product most likely belongs to.
 */
export async function loadPanelProductForm(input: {
  supplierId: string;
  productId?: string | undefined;
}) {
  const [product, categories, taxDefaults, brand] = await Promise.all([
    input.productId === undefined
      ? Promise.resolve(null)
      : getSupplierPanelProduct(database, {
          supplierId: input.supplierId,
          productId: input.productId,
        }),
    loadProductCategories(),
    getSupplierTaxDefaults(database, input.supplierId),
    findSupplierNiche(database, input.supplierId),
  ]);
  return {
    product,
    categories,
    taxDefaults,
    brandNiche: brand?.niche ?? null,
    productGridEnabled: environment.PRODUCT_GRID_ENABLED,
  };
}

/** Database failures become one clear message; typed errors pass through unchanged. */
export async function panelWrite<TResult>(
  event: string,
  write: () => Promise<TResult>,
): Promise<TResult> {
  try {
    return await write();
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }
    logger.error(event, { error });
    throw new AppError("CONFLICT", "Não foi possível salvar o produto, tente de novo.", {
      cause: error,
    });
  }
}

/**
 * An approved product's stock and cost reach the resellers' listings: paid items that came up
 * short get the new units first, then the worker syncs. Both run after the save committed.
 */
export async function propagateApprovedChange(productIds: readonly string[]): Promise<void> {
  try {
    await reserveShortItems(database, [...productIds]);
  } catch (error) {
    logger.error("supplier_panel.short_reservation_failed", { productIds, error });
  }
  await requestStockSync("supplier_panel.catalog_sync_deferred");
}

/**
 * A cost raise that would put resellers' live listings at a loss waits for the supplier to
 * confirm it (`confirmedCostCents`), after reading how many; null when the save may go on.
 */
async function unconfirmedCostRise(
  input: CatalogSaveDraftInput,
  previousCostCents: number | undefined,
) {
  const costCents = input.values.costCents;
  if (previousCostCents === undefined || costCents <= previousCostCents) {
    return null;
  }
  if (input.confirmedCostCents === costCents) {
    return null;
  }
  const loss = await costRiseLoss(input.productId, costCents);
  if (loss.listings === 0) {
    return null;
  }
  return { saved: false as const, costRise: { costCents, previousCostCents, ...loss } };
}

/**
 * Autosave answers a conflict (another tab, a sale) as a result, not an error: the form must
 * stop saving and tell the supplier, and a server function error reaches the browser without
 * its code. A raised cost pauses the listings it put at a loss before the worker syncs.
 */
export async function writePanelDraft(input: CatalogSaveDraftInput) {
  const before = await findSupplierProductCosts(database, {
    supplierId: input.supplierId,
    productIds: [input.productId],
  });
  const costRise = await unconfirmedCostRise(input, before.get(input.productId));
  if (costRise !== null) {
    return costRise;
  }
  const result = await panelWrite("supplier_panel.draft_save_failed", async () => {
    try {
      return { saved: true as const, product: await saveSupplierPanelDraft(database, input) };
    } catch (error) {
      if (hasErrorCode(error, "CONFLICT")) {
        return { saved: false as const, conflict: error.message };
      }
      throw error;
    }
  });
  if (result.saved && result.product.reviewStatus === "approved") {
    await pauseListingsLosingMoneyAfterCostChange(productsWithRaisedCost(before, [result.product]));
    await propagateApprovedChange([result.product.id]);
  }
  return result;
}

/** Publishing approves at once (no team review), so the product reaches resellers right away. */
export async function writePanelSubmission(ref: CatalogProductRef) {
  const product = await panelWrite(
    "supplier_panel.submit_failed",
    async () => await submitSupplierPanelProduct(database, ref),
  );
  await propagateApprovedChange([product.id]);
  return product;
}

export async function writePanelApproval(ref: CatalogProductRef, reviewerId: string) {
  const product = await panelWrite(
    "supplier_panel.approve_failed",
    async () => await approveSupplierPanelProduct(database, { ...ref, reviewerId }),
  );
  await propagateApprovedChange([product.id]);
  return product;
}

/**
 * The same switch the team and the spreadsheet's "ativo" column use: off sale pauses the
 * resellers' live listings, and the sync sends their zero stock right away.
 */
export async function writePanelActive(input: CatalogSetActiveInput) {
  const { product, pausedTargets } = await panelWrite(
    "supplier_panel.active_save_failed",
    async () => await setAdminSupplierProductActive(database, input),
  );
  // The catalog audit records team actions only, so the supplier's switch is traced here.
  logger.info("supplier_panel.product_active_changed", {
    supplierId: input.supplierId,
    productId: product.id,
    active: product.active,
    pausedTargets,
  });
  await requestStockSync("supplier_panel.catalog_sync_deferred");
  return { id: product.id, active: product.active, pausedTargets };
}

/** Only a product no reseller published or sold; anything else is refused with a conflict. */
export async function writePanelDeletion(ref: CatalogProductRef) {
  await panelWrite(
    "supplier_panel.delete_failed",
    async () => await deleteUnsoldSupplierPanelProduct(database, ref),
  );
  logger.info("supplier_panel.product_deleted", {
    supplierId: ref.supplierId,
    productId: ref.productId,
  });
  return { id: ref.productId };
}

export async function writePanelRejection(input: CatalogRejectInput, reviewerId: string) {
  return await panelWrite(
    "supplier_panel.reject_failed",
    async () => await rejectSupplierPanelProduct(database, { ...input, reviewerId }),
  );
}
