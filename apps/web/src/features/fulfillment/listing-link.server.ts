import {
  getSellableProducts,
  linkOrderItemToProduct,
  listAdsWithoutProduct,
} from "@sellbridge/database/repositories";
import { validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { withDeadline } from "@sellbridge/shared/deadline";
import { database } from "@/lib/server/database";
import { enqueueAutoForward } from "@/lib/server/queues";
import { requestStockSync } from "@/lib/server/stock-sync";

const AUTO_FORWARD_REQUEST_DEADLINE_IN_MS = 3000;

/**
 * The order only went to the auto-forward once, when it arrived; tied now, it may go on its own.
 * The link is already saved, so a slow or missing Redis is logged and the reseller forwards by hand.
 */
async function requestAutoForwards(orderIds: ReadonlySet<string>): Promise<void> {
  await Promise.all(
    [...orderIds].map(async (orderId) => {
      try {
        await withDeadline(
          enqueueAutoForward(orderId),
          AUTO_FORWARD_REQUEST_DEADLINE_IN_MS,
          "Encaminhamento automático",
        );
      } catch (error) {
        logger.warn("order.auto_forward_after_link_deferred", { orderId, error });
      }
    }),
  );
}

/** The cost comes from the catalog, never from the browser. */
async function tieOrderItem(tenantId: string, input: { orderItemId: string; productId: string }) {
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
  return result;
}

/**
 * Ties an order item sold from an ad made directly on Shopee to a catalog product the reseller
 * may sell, then asks to forward on its own every paid order the link completed.
 */
export async function linkOrderItem(
  tenantId: string,
  input: { orderItemId: string; productId: string },
) {
  const result = await tieOrderItem(tenantId, input);
  await requestAutoForwards(new Set(result.paidOrderIds));
  return { linkedItems: result.linkedItems, remembered: result.remembered };
}

/**
 * Ties several items of one sale at once, each to its own product, one after the other so each
 * link keeps its own stock move. Stops at the first failure: the items before it stay tied.
 * The completed paid orders are then asked to forward on their own, once each.
 */
export async function linkOrderItems(
  tenantId: string,
  links: readonly { orderItemId: string; productId: string }[],
) {
  let linkedItems = 0;
  const paidOrderIds = new Set<string>();
  try {
    for (const link of links) {
      const result = await tieOrderItem(tenantId, link);
      linkedItems += result.linkedItems;
      for (const orderId of result.paidOrderIds) {
        paidOrderIds.add(orderId);
      }
    }
  } finally {
    // Asked once the whole sale is tied; after a failure, for the links that were saved.
    await requestAutoForwards(paidOrderIds);
  }
  return { linkedItems };
}

/** Outside ads whose sales still wait for a product, for the list on Publicações. */
export async function adsWithoutProduct(tenantId: string) {
  return listAdsWithoutProduct(database, tenantId);
}
