import { loadProductCategories } from "@/lib/server/reference-data";
import { pauseListingsLosingMoneyAfterCostChange } from "@/features/listings/listing-loss-pause.server";
import { createHash } from "node:crypto";
import {
  countSuppliersWithoutPanel,
  listSupplierFilterOptions,
  getAdminSupplier,
  findSupplierProductCosts,
  importSupplierProducts,
  productsWithRaisedCost,
  listAdminSupplierProducts,
  listAdminSuppliers,
  listSupplierSellers,
  previewSupplierProductImport,
  listRemovedSupplierProducts,
  reserveShortItems,
  restoreSupplierProduct,
  saveAdminSupplier,
  saveAdminSupplierProduct,
  setAdminSupplierActive,
  setAdminSupplierProductActive,
  type SupplierProductImportPlan,
} from "@sellbridge/database/repositories";
import { AppError, conflictError, isAppError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { parseProductCsv } from "@sellbridge/shared/product-csv";
import type { z } from "zod";
import type {
  AdminSupplierListSearch,
  AdminSupplierSearch,
  adminConfirmProductCsvSchema,
  adminProductCsvSchema,
  adminSaveProductSchema,
  adminSaveSupplierSchema,
  adminSetProductActiveSchema,
} from "@sellbridge/shared/schemas";
import { database } from "@/lib/server/database";
import { productGridEnabled } from "@/lib/server/product-grid-switch";
import { requestStockSync } from "@/lib/server/stock-sync";

/** A page of suppliers, how many active ones still have no panel login, and the filter options. */
export async function loadAdminSuppliers(search: AdminSupplierListSearch) {
  const [page, withoutPanelCount, filterOptions] = await Promise.all([
    listAdminSuppliers(database, search.query, search, {
      panel: search.panel,
      situation: search.situacao,
      receiving: search.recebimento,
      state: search.uf,
      niche: search.nicho,
    }),
    countSuppliersWithoutPanel(database),
    listSupplierFilterOptions(database),
  ]);
  return { ...page, withoutPanelCount, filterOptions };
}

/** The supplier, the categories for its products and the shops that sell it. */
export async function loadAdminSupplier(supplierId: string) {
  const [detail, categories, sellers] = await Promise.all([
    getAdminSupplier(database, supplierId),
    loadProductCategories(),
    listSupplierSellers(database, supplierId),
  ]);
  return { ...detail, categories, sellers };
}

export async function loadAdminProducts(input: AdminSupplierSearch & { supplierId: string }) {
  return await listAdminSupplierProducts(database, input.supplierId, input.query, input);
}

/** The supplier's products the team deleted but kept, for the "Excluídos" list. */
export async function loadRemovedProducts(input: AdminSupplierSearch & { supplierId: string }) {
  return await listRemovedSupplierProducts(database, input.supplierId, input);
}

export async function writeProductRestore(ref: { supplierId: string; productId: string }) {
  await catalogWrite(async () => await restoreSupplierProduct(database, ref));
}

async function catalogWrite<TResult>(write: () => Promise<TResult>): Promise<TResult> {
  try {
    return await write();
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }
    // The admin only reads "avise o time técnico": the team needs the real reason in the logs.
    logger.error("admin_catalog.write_failed", { error });
    throw new AppError(
      "CONFLICT",
      "O catálogo não foi salvo. Tente de novo em alguns segundos; se repetir, avise o time técnico.",
      {
        cause: error,
      },
    );
  }
}

/**
 * Paid items that came up short get the new units first, before the sync offers them to new
 * buyers. Runs after the catalog write commits: a failure here leaves the shortage as it was
 * (it is retried on the next count or order update), never the count unsaved.
 */
async function reserveRestockedShortages(productIds: readonly string[]): Promise<void> {
  try {
    await reserveShortItems(database, productIds);
  } catch (error) {
    logger.error("admin.short_reservation_failed", { productIds: productIds.length, error });
  }
}

/** A committed write remains successful if Redis fails; the scheduled worker retries from the database. */
async function requestSynchronization(): Promise<boolean> {
  return await requestStockSync("admin.catalog_sync_deferred");
}

/** Like every catalog write, a saved supplier asks the worker to sync right away. */
export async function writeAdminSupplier(input: z.infer<typeof adminSaveSupplierSchema>) {
  const supplier = await catalogWrite(async () => await saveAdminSupplier(database, input));
  return { ...supplier, synchronizationQueued: await requestSynchronization() };
}

/** Deactivating pauses the supplier's live listings; the sync sends their zero stock right away. */
export async function writeSupplierActive(input: { supplierId: string; active: boolean }) {
  const { supplier, pausedTargets } = await catalogWrite(
    async () => await setAdminSupplierActive(database, input.supplierId, input.active),
  );
  return { ...supplier, pausedTargets, synchronizationQueued: await requestSynchronization() };
}

/** A cost the save raised pauses the resellers' listings it put at a loss, before the sync. */
export async function writeAdminProduct(input: z.infer<typeof adminSaveProductSchema>) {
  const before =
    input.productId === undefined
      ? new Map<string, number>()
      : await findSupplierProductCosts(database, {
          supplierId: input.supplierId,
          productIds: [input.productId],
        });
  const product = await catalogWrite(async () => await saveAdminSupplierProduct(database, input));
  await pauseListingsLosingMoneyAfterCostChange(productsWithRaisedCost(before, [product]));
  await reserveRestockedShortages([product.id]);
  return { product, synchronizationQueued: await requestSynchronization() };
}

export async function writeProductActive(input: z.infer<typeof adminSetProductActiveSchema>) {
  const { product, pausedTargets } = await catalogWrite(
    async () => await setAdminSupplierProductActive(database, input),
  );
  return { ...product, pausedTargets, synchronizationQueued: await requestSynchronization() };
}

function previewToken(content: string, plan: SupplierProductImportPlan): string {
  return createHash("sha256").update(content).update(plan.revision).digest("hex");
}

export async function previewAdminProductCsv(input: z.infer<typeof adminProductCsvSchema>) {
  const parsed = parseProductCsv(input.content, {
    gridColumns: productGridEnabled(),
    capStock: true,
  });
  const plan = await previewSupplierProductImport(database, input.supplierId, parsed.rows);
  return {
    created: plan.created,
    updated: plan.updated,
    emojisRemoved: parsed.emojisRemoved,
    stockCapped: parsed.stockCapped,
    zerosRestored: parsed.zerosRestored,
    errors: [...parsed.errors, ...plan.errors].toSorted(
      (first, second) => first.line - second.line,
    ),
    previewToken: previewToken(input.content, plan),
    grids: plan.grids.length,
    gridCombinations: plan.grids.reduce((sum, grid) => sum + grid.combinations.length, 0),
    notices: plan.notices,
  };
}

/**
 * Imports the confirmed preview. Every row goes through review, from the admin as from the
 * supplier panel (PR #44): a complete product waits in the review queue, an incomplete one stays
 * a draft. Decided on 2026-10-25; before, the admin's import approved every row at once.
 */
export async function confirmAdminProductCsv(input: z.infer<typeof adminConfirmProductCsvSchema>) {
  const parsed = parseProductCsv(input.content, {
    gridColumns: productGridEnabled(),
    capStock: true,
  });
  if (parsed.errors.length > 0) {
    throw validationError("Corrija os erros do CSV antes de importar");
  }
  const before = await findSupplierProductCosts(database, { supplierId: input.supplierId });
  const result = await catalogWrite(
    async () =>
      await importSupplierProducts(database, {
        supplierId: input.supplierId,
        rows: parsed.rows,
        reviewAt: new Date(),
        validatePreview: (plan) => {
          if (previewToken(input.content, plan) !== input.previewToken) {
            throw conflictError(
              "O catálogo mudou desde a prévia. Gere uma nova prévia antes de confirmar",
            );
          }
        },
      }),
  );
  const { productIds, ...counts } = result;
  const after = await findSupplierProductCosts(database, {
    supplierId: input.supplierId,
    productIds,
  });
  await pauseListingsLosingMoneyAfterCostChange(
    productsWithRaisedCost(
      before,
      [...after].map(([id, costCents]) => ({ id, costCents })),
    ),
  );
  await reserveRestockedShortages(productIds);
  return { ...counts, synchronizationQueued: await requestSynchronization() };
}
