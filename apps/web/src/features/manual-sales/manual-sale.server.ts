import {
  cancelTypedSale,
  ensureManualStore,
  getSellableProducts,
  listRecentManualSaleProductIds,
  listSellableCatalog,
  recordManualOrder,
  type ManualOrderItem,
} from "@sellbridge/database/repositories";
import { isAppError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { ManualSale } from "@sellbridge/shared/schemas";
import { billingRules } from "@/features/billing/billing-config.server";
import { withResellerPrices } from "@/features/supplier-payments/reseller-price.server";
import { database } from "@/lib/server/database";
import { requestStockSync } from "@/lib/server/stock-sync";
import { inSaleOrder } from "./sold-before";

const PRODUCT_RESULTS = 6;
const SOLD_BEFORE_PRODUCTS = 4;

type SellableProduct = Awaited<ReturnType<typeof getSellableProducts>>[number];

function foundProduct(product: SellableProduct) {
  return {
    id: product.id,
    title: product.title,
    sku: product.sku,
    supplierName: product.supplierName,
    imageUrl: product.imageUrl,
    stock: product.stock,
    costCents: product.costCents,
    suggestedPriceCents: product.suggestedPriceCents,
  };
}

/**
 * One page of the products a reseller may add to a manual sale, matching what was typed, with how
 * many match in all so the dialog can offer the next page.
 */
export async function searchManualSaleProducts(
  tenantId: string,
  query: string,
  pageNumber: number,
) {
  const page = await listSellableCatalog(
    database,
    tenantId,
    { search: query.trim() === "" ? undefined : query, sort: "title" },
    { page: pageNumber, pageSize: PRODUCT_RESULTS },
  );
  const items = (await withResellerPrices(page.items)).map(foundProduct);
  return { items, total: page.total, page: page.page, totalPages: page.totalPages };
}

/** The products this reseller already sold by hand and can still sell, the one sold last first. */
export async function soldBeforeProducts(tenantId: string) {
  const productIds = await listRecentManualSaleProductIds(database, tenantId, SOLD_BEFORE_PRODUCTS);
  if (productIds.length === 0) {
    return [];
  }
  const products = await getSellableProducts(database, tenantId, productIds);
  return (await withResellerPrices(inSaleOrder(productIds, products))).map(foundProduct);
}

/**
 * Prices and costs come from the catalog, never from the browser; a product no longer sold stops the
 * sale. The stored cost is the supplier's own: the payment fee is added when the reseller pays.
 */
async function manualOrderItems(tenantId: string, sale: ManualSale): Promise<ManualOrderItem[]> {
  const products = await getSellableProducts(
    database,
    tenantId,
    sale.items.map((item) => item.productId),
  );
  const productsById = new Map(products.map((product) => [product.id, product]));
  return sale.items.map((item) => {
    const product = productsById.get(item.productId);
    if (product === undefined) {
      throw validationError(
        "Um dos produtos não está mais à venda. Tire-o da lista e escolha outro.",
      );
    }
    return {
      supplierProductId: product.id,
      title: product.title,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      costCents: product.costCents,
    };
  });
}

async function recordNewSale(tenantId: string, sale: ManualSale): Promise<string> {
  const items = await manualOrderItems(tenantId, sale);
  const storeConnectionId = await ensureManualStore(database, tenantId, sale.channel);
  const result = await recordManualOrder(database, tenantId, storeConnectionId, {
    externalOrderId: sale.externalOrderId,
    buyerName: sale.buyerName,
    orderedAt: new Date(),
    marketplaceFeeCents: sale.marketplaceFeeCents,
    items,
    billing: billingRules(),
  });
  logger.info("manual_sale.recorded", { orderId: result.orderId, channel: sale.channel });
  if (result.stockMoves > 0) {
    await requestStockSync("manual_sale.stock_sync_deferred");
  }
  return result.orderId;
}

export type RecordedManualSale =
  | { readonly status: "recorded"; readonly orderId: string }
  | { readonly status: "already_recorded"; readonly orderId: string; readonly message: string };

/**
 * Records the sale on the channel's manual store and returns the new order to forward, or the
 * order the reseller already has for that number.
 */
export async function recordManualSale(
  tenantId: string,
  sale: ManualSale,
): Promise<RecordedManualSale> {
  try {
    return { status: "recorded", orderId: await recordNewSale(tenantId, sale) };
  } catch (error) {
    if (!isAppError(error) || error.details.existingOrderId === undefined) {
      throw error;
    }
    const orderId = error.details.existingOrderId;
    logger.info("manual_sale.already_recorded", { orderId, channel: sale.channel });
    return { status: "already_recorded", orderId, message: error.userMessage };
  }
}

/** Cancels a sale typed by mistake and offers its units again on the reseller's ads. */
export async function cancelManualSale(tenantId: string, orderId: string): Promise<void> {
  const stockMoves = await cancelTypedSale(database, tenantId, orderId);
  logger.info("manual_sale.cancelled", { orderId, stockMoves });
  if (stockMoves > 0) {
    await requestStockSync("manual_sale.stock_sync_deferred");
  }
}
