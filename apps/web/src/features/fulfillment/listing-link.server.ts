import {
  getSellableProducts,
  linkOrderItemToProduct,
  listAdsWithoutProduct,
} from "@sellbridge/database/repositories";
import { validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { requestStockSync } from "@/lib/server/stock-sync";

/**
 * Ties an order item sold from an ad made directly on Shopee to a catalog product the reseller
 * may sell. The cost comes from the catalog, never from the browser.
 */
export async function linkOrderItem(
  tenantId: string,
  input: { orderItemId: string; productId: string },
) {
  const [product] = await getSellableProducts(database, tenantId, [input.productId], {
    includeClosedStores: true,
    includeGridCombinations: true,
  });
  if (product === undefined) {
    throw validationError("Este produto não está mais à venda. Escolha outro.");
  }
  const result = await linkOrderItemToProduct(database, {
    tenantId,
    orderItemId: input.orderItemId,
    supplierProductId: product.id,
    costCents: product.costCents,
  });
  logger.info("order_item.linked", {
    orderId: result.orderId,
    linkedItems: result.linkedItems,
    remembered: result.remembered,
  });
  if (result.stockMoves > 0) {
    await requestStockSync("order_item_link.stock_sync_deferred");
  }
  return { linkedItems: result.linkedItems, remembered: result.remembered };
}

/**
 * Ties several items of one sale at once, each to its own product, one after the other so each
 * link keeps its own stock move. Stops at the first failure: the items before it stay tied.
 */
export async function linkOrderItems(
  tenantId: string,
  links: readonly { orderItemId: string; productId: string }[],
) {
  let linkedItems = 0;
  for (const link of links) {
    const result = await linkOrderItem(tenantId, link);
    linkedItems += result.linkedItems;
  }
  return { linkedItems };
}

/** Outside ads whose sales still wait for a product, for the list on Publicações. */
export async function adsWithoutProduct(tenantId: string) {
  return listAdsWithoutProduct(database, tenantId);
}
