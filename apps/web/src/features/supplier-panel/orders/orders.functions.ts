import { shipmentUpdateSchema } from "@sellbridge/shared/schemas";
import {
  batchAcceptSchema,
  batchLabelsSchema,
  markOutOfStockSchema,
  supplierIdSchema,
  supplierShipmentCountsSchema,
  supplierShipmentDetailSchema,
  supplierScanSchema,
  supplierShipmentsSearchSchema,
  undoOutOfStockSchema,
} from "@sellbridge/shared/supplier-panel-orders-schema";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { blockedContactLogging } from "@/lib/server/blocked-contact-logging";
import { supplierPanelMiddleware } from "@/lib/server/middleware";
import { printSupplierLabels } from "./batch-labels.server";
import { dispatchFromMarketplace, loadDispatchTrackingCode } from "./marketplace-dispatch.server";
import { scanSupplierShipment } from "./scan.server";
import {
  acceptSupplierShipments,
  loadSupplierResellers,
  loadSupplierResellerStores,
  loadSupplierShipment,
  loadSupplierShipmentCounts,
  loadSupplierShipments,
  retrySupplierInvoice,
  writeSupplierShipmentUpdate,
} from "./orders.server";
import { markParcelOutOfStock, undoParcelOutOfStock } from "./out-of-stock.server";
import { loadSupplierParcelTracking } from "./parcel-tracking.server";

export const listSupplierShipmentsFn = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(supplierShipmentsSearchSchema)
  .handler(async ({ data }) => await loadSupplierShipments(data));

export const countSupplierShipmentsFn = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(supplierShipmentCountsSchema)
  .handler(async ({ data }) => await loadSupplierShipmentCounts(data));

export const getSupplierPanelShipmentFn = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(supplierShipmentDetailSchema)
  .handler(async ({ data }) => await loadSupplierShipment(data));

export const getSupplierParcelTrackingFn = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(supplierShipmentDetailSchema)
  .handler(async ({ data }) => await loadSupplierParcelTracking(data));

export const updateSupplierPanelShipmentFn = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware, blockedContactLogging("supplier_panel")])
  .validator(z.object({ supplierId: supplierIdSchema, update: shipmentUpdateSchema }))
  .handler(async ({ data }) => await writeSupplierShipmentUpdate(data));

/** The code that fills the dispatch form of a parcel on the marketplace label. */
export const getDispatchTrackingCodeFn = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(supplierShipmentDetailSchema)
  .handler(async ({ data }) => await loadDispatchTrackingCode(data));

/** "Marcar como enviado" with no code in the form: the server reads it from the marketplace. */
export const dispatchSupplierShipmentFromMarketplaceFn = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware, blockedContactLogging("supplier_panel")])
  .validator(
    z.object({
      supplierId: supplierIdSchema,
      shipmentId: z.uuid(),
      carrier: shipmentUpdateSchema.shape.carrier,
      note: z.string().max(1000).default(""),
    }),
  )
  .handler(async ({ data }) => await dispatchFromMarketplace(data));

export const markSupplierParcelOutOfStockFn = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware])
  .validator(markOutOfStockSchema)
  .handler(async ({ data }) => await markParcelOutOfStock(data));

export const undoSupplierParcelOutOfStockFn = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware])
  .validator(undoOutOfStockSchema)
  .handler(async ({ data }) => await undoParcelOutOfStock(data));

export const retrySupplierInvoiceFn = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware])
  .validator(supplierShipmentDetailSchema)
  .handler(
    async ({ data, context }) =>
      await retrySupplierInvoice({
        ...data,
        actor: { viewerKind: context.viewer.kind, impersonatedBy: context.impersonatedBy },
      }),
  );

export const acceptSupplierShipmentsFn = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware])
  .validator(batchAcceptSchema)
  .handler(async ({ data }) => await acceptSupplierShipments(data));

export const printSupplierLabelsFn = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware])
  .validator(batchLabelsSchema)
  .handler(async ({ data }) => await printSupplierLabels(data));

export const listSupplierResellerStoresFn = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(z.object({ supplierId: supplierIdSchema }))
  .handler(async ({ data }) => await loadSupplierResellerStores(data.supplierId));

export const listSupplierResellersFn = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(z.object({ supplierId: supplierIdSchema }))
  .handler(async ({ data }) => await loadSupplierResellers(data.supplierId));

export const scanSupplierShipmentFn = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware])
  .validator(supplierScanSchema)
  .handler(async ({ data }) => await scanSupplierShipment(data));
