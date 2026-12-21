import { z } from "zod";
import { MAX_PAGE, searchQuery } from "../schemas/common.ts";
import { optionalParameter, withFallback } from "../schemas/fallback.ts";
import { MAX_PRODUCT_STOCK, openedShelfCountSchema } from "../schemas/admin-suppliers.ts";
import {
  FULFILLMENT_STATUSES,
  labelFormatSchema,
  OPERATION_PERIODS,
} from "../schemas/fulfillment.ts";
import { isoDateSchema } from "../schemas/period.ts";
import { marketplaceSchema } from "../schemas/stores.ts";
import { SUPPLIER_LABEL_STATES } from "./supplier-order-labels.ts";
import {
  DEFAULT_SUPPLIER_ORDER_TAB,
  shownSupplierOrderTab,
  tabForSearch,
  SUPPLIER_ORDER_TABS,
} from "./supplier-panel-orders-tabs.ts";

/**
 * The supplier whose parcels are read or moved. Taken as a parameter, never from the request:
 * the access layer (supplier login) resolves it from the session and passes it in.
 */
export const supplierIdSchema = z.uuid({ error: "Fornecedor inválido" });

/** Whether the reseller already paid the supplier for the parcel through SellBridge. */
export const SUPPLIER_PAYMENT_FILTERS = ["paid", "unpaid"] as const;
export type SupplierPaymentFilter = (typeof SUPPLIER_PAYMENT_FILTERS)[number];

/**
 * The order of a queue tab: the nearest deadline first (late ones on top), or the latest sales
 * first, for a supplier looking for the sale that just came in.
 */
export const SUPPLIER_ORDER_SORTS = ["deadline", "recent"] as const;
export type SupplierOrderSort = (typeof SUPPLIER_ORDER_SORTS)[number];

/** The reseller's organization id, as the auth library writes it: text, not a uuid. */
const resellerIdSchema = z.string().trim().min(1).max(200);

/** Shipments a batch may move at once: a screenful, so the confirmation lists every one. */
export const MAX_BATCH_SHIPMENTS = 50;

/**
 * The list filters besides the tab: the search (order number, tracking code, buyer, reseller
 * store or SKU), the sale date, the channel, the reseller, the reseller's store, the label state
 * and whether the supplier was paid.
 */
const shipmentFiltersShape = {
  query: searchQuery().default(""),
  period: z.enum(OPERATION_PERIODS).default("all"),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  channel: marketplaceSchema.optional(),
  reseller: resellerIdSchema.optional(),
  store: z.uuid().optional(),
  label: z.enum(SUPPLIER_LABEL_STATES).optional(),
  payment: z.enum(SUPPLIER_PAYMENT_FILTERS).optional(),
};

export const supplierShipmentsSearchSchema = z.object({
  supplierId: supplierIdSchema,
  tab: z.enum(SUPPLIER_ORDER_TABS).default(DEFAULT_SUPPLIER_ORDER_TAB),
  ...shipmentFiltersShape,
  sort: z.enum(SUPPLIER_ORDER_SORTS).default("deadline"),
  page: z.number().int().min(1).max(MAX_PAGE).default(1),
});
export type SupplierShipmentsSearch = z.infer<typeof supplierShipmentsSearchSchema>;

export const supplierShipmentCountsSchema = z.object({
  supplierId: supplierIdSchema,
  ...shipmentFiltersShape,
});
export type SupplierShipmentCountsSearch = z.infer<typeof supplierShipmentCountsSchema>;

export const supplierShipmentDetailSchema = z.object({
  supplierId: supplierIdSchema,
  shipmentId: z.uuid({ error: "Pedido inválido" }),
});

/** A parcel never comes near it; the cap only bounds what one request may carry. */
const MAX_PARCEL_ITEMS = 100;

/** The supplier's "Sem estoque": the parcel's step, and each item that ran out with the units left. */
export const markOutOfStockSchema = z.object({
  supplierId: supplierIdSchema,
  shipmentId: z.uuid({ error: "Pedido inválido" }),
  status: z.enum(FULFILLMENT_STATUSES),
  items: z
    .array(
      z.object({
        orderItemId: z.uuid({ error: "Produto inválido" }),
        unitsLeft: z
          .number({ error: "Digite quantas unidades você tem agora, por exemplo 0." })
          .int("Digite um número inteiro, por exemplo 0 ou 3.")
          .min(0, "Digite 0 ou mais unidades.")
          .max(MAX_PRODUCT_STOCK, "Digite no máximo 10 milhões de unidades."),
      }),
    )
    .max(MAX_PARCEL_ITEMS, `Escolha até ${MAX_PARCEL_ITEMS} produtos`),
});
export type MarkOutOfStockInput = z.infer<typeof markOutOfStockSchema>;

/** Undoing it at once: the mark is cleared and each product gets its count back. */
export const undoOutOfStockSchema = z.object({
  supplierId: supplierIdSchema,
  shipmentId: z.uuid({ error: "Pedido inválido" }),
  status: z.enum(FULFILLMENT_STATUSES),
  products: z
    .array(
      z.object({
        productId: z.uuid({ error: "Produto inválido" }),
        /** The count before the mark, which may sit below zero after a sale shipped short. */
        previousStock: openedShelfCountSchema,
        newStock: z.number().int().min(0).max(MAX_PRODUCT_STOCK),
      }),
    )
    .max(MAX_PARCEL_ITEMS, `Escolha até ${MAX_PARCEL_ITEMS} produtos`),
});
export type UndoOutOfStockInput = z.infer<typeof undoOutOfStockSchema>;

export const batchAcceptSchema = z.object({
  supplierId: supplierIdSchema,
  shipmentIds: z
    .array(z.uuid({ error: "Pedido inválido" }))
    .min(1, "Selecione ao menos um pedido")
    .max(MAX_BATCH_SHIPMENTS, `Selecione até ${MAX_BATCH_SHIPMENTS} pedidos por vez`)
    .refine((ids) => new Set(ids).size === ids.length, "Há pedidos repetidos na seleção"),
});
export type BatchAcceptInput = z.infer<typeof batchAcceptSchema>;

/**
 * The parcels whose marketplace labels are printed together, one file per reseller store (and per
 * carrier for Shopee). `renewDocument` asks Shopee for new documents over ones left processing.
 */
export const batchLabelsSchema = batchAcceptSchema.extend({
  format: labelFormatSchema,
  renewDocument: z.boolean().default(false),
});
export type BatchLabelsInput = z.infer<typeof batchLabelsSchema>;

/** The Pedidos screen's address: tab, filters and page survive a reload or a shared link. */
export const supplierOrdersUrlSearchSchema = z
  .object({
    tab: withFallback(
      z
        .enum(SUPPLIER_ORDER_TABS)
        .default(DEFAULT_SUPPLIER_ORDER_TAB)
        .transform(shownSupplierOrderTab),
      DEFAULT_SUPPLIER_ORDER_TAB,
    ),
    query: optionalParameter(searchQuery()),
    period: withFallback(z.enum(OPERATION_PERIODS).default("all"), "all"),
    from: optionalParameter(isoDateSchema),
    to: optionalParameter(isoDateSchema),
    channel: optionalParameter(marketplaceSchema),
    reseller: optionalParameter(resellerIdSchema),
    store: optionalParameter(z.uuid()),
    label: optionalParameter(z.enum(SUPPLIER_LABEL_STATES)),
    payment: optionalParameter(z.enum(SUPPLIER_PAYMENT_FILTERS)),
    sort: withFallback(z.enum(SUPPLIER_ORDER_SORTS).default("deadline"), "deadline"),
    page: withFallback(z.coerce.number().int().min(1).max(MAX_PAGE).default(1), 1),
  })
  .transform((search) => ({ ...search, tab: tabForSearch(search.tab, search.query) }));
export type SupplierOrdersUrlSearch = z.infer<typeof supplierOrdersUrlSearchSchema>;

/**
 * The barcode check: "picking" brings a parcel to "Pronto para envio", "dispatch" sends it with
 * the tracking it already has. The reader types the order number or the tracking code.
 */
export const SUPPLIER_SCAN_MODES = ["picking", "dispatch"] as const;
export type SupplierScanMode = (typeof SUPPLIER_SCAN_MODES)[number];

export const supplierScanSchema = z.object({
  supplierId: supplierIdSchema,
  code: z.string().trim().min(1, "Leia ou digite um código").max(100, "Código longo demais"),
  mode: z.enum(SUPPLIER_SCAN_MODES),
});
export type SupplierScanInput = z.infer<typeof supplierScanSchema>;
