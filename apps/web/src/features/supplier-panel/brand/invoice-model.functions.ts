import {
  getSavedInvoiceModel,
  isDirectInvoiceUnconfirmed,
  keepDirectInvoice,
} from "@sellbridge/database/repositories";
import { conflictError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { supplierImportSupplierSchema } from "@sellbridge/shared/supplier-panel-import-schemas";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { supplierPanelMiddleware } from "@/lib/server/middleware";

/**
 * The model as saved (the form may hold an unsaved choice) and whether Marca asks the supplier to
 * confirm the direct note (decision of 04/12/2026).
 */
export const supplierInvoiceModelNotice = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(supplierImportSupplierSchema)
  .handler(async ({ data }) => {
    const [savedModel, directInvoiceUnconfirmed] = await Promise.all([
      getSavedInvoiceModel(database, data.supplierId),
      isDirectInvoiceUnconfirmed(database, data.supplierId),
    ]);
    return { savedModel, directInvoiceUnconfirmed };
  });

/** "Manter direto para o cliente": the supplier keeps the direct note and is not asked again. */
export const supplierKeepDirectInvoice = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware])
  .validator(supplierImportSupplierSchema)
  .handler(async ({ data }) => {
    const kept = await keepDirectInvoice(database, data.supplierId);
    if (!kept) {
      throw conflictError(
        "A sua nota não está mais em “Direto para o cliente”. Atualize a página para ver como ela sai agora.",
      );
    }
    logger.info("supplier_panel.direct_invoice_kept", { supplierId: data.supplierId });
    return { kept };
  });
