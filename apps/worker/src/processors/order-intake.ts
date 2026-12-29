import type { Database } from "@sellbridge/database";
import {
  listRefundedLateParcels,
  findSaleRefusal,
  upsertMarketplaceOrder,
  type UpsertOrderResult,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { formatCents } from "@sellbridge/shared/money";
import { type MarketplaceOrder, sealShippingAddress } from "@sellbridge/marketplaces";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";

export interface OrderIntakeDependencies {
  database: Database;
  cipher: TokenCipher;
  /** Asks the stock and price sync to run now instead of at its next scheduled run. */
  requestStockSync: () => Promise<void>;
  /**
   * Asks to forward a paid order to its suppliers on its own (item 21.b; a no-op when off).
   * `decidedAt` asks again for an order that waited for the buyer's request to cancel.
   */
  requestAutoForward: (orderId: string, decidedAt?: Date) => Promise<void>;
  /** Pauses the listing the order sold at a loss, by the fee really charged; absent checks nothing. */
  checkSaleLoss?: (sale: { orderId: string; order: MarketplaceOrder }) => Promise<unknown>;
}

/** Where an order came from, for the logs: a marketplace notification or a reconnection catch-up. */
export type OrderSource = { webhookEventId: string } | { storeConnectionId: string };

/**
 * The order is saved either way: when Redis is down, the scheduled sync sends the new count a
 * few minutes later, so a failed request is logged, not thrown.
 */
async function requestStockSyncSafely(
  dependencies: OrderIntakeDependencies,
  source: OrderSource,
): Promise<void> {
  try {
    await dependencies.requestStockSync();
  } catch (error) {
    logger.warn("stock.sync_deferred", { ...source, error });
  }
}

const AUTO_FORWARD_DEFERRED_REASON =
  "A venda foi salva, mas não entrou na fila do encaminhamento automático. Encaminhe o pedido ao fornecedor à mão.";

/**
 * Same as the stock sync: the order is saved, and a failed request is logged, not thrown. No
 * sweep asks again, so the log reaches the team on Problemas.
 */
export async function requestAutoForwardSafely(
  dependencies: Pick<OrderIntakeDependencies, "requestAutoForward">,
  context: {
    source: OrderSource;
    store: { id: string; tenantId: string };
    orderId: string;
    decidedAt?: Date | undefined;
  },
): Promise<void> {
  try {
    await (context.decidedAt === undefined
      ? dependencies.requestAutoForward(context.orderId)
      : dependencies.requestAutoForward(context.orderId, context.decidedAt));
  } catch (error) {
    logger.warn("order.auto_forward_deferred", {
      ...context.source,
      tenantId: context.store.tenantId,
      storeConnectionId: context.store.id,
      orderId: context.orderId,
      reason: AUTO_FORWARD_DEFERRED_REASON,
      problemKey: `auto-forward-deferred:${context.orderId}`,
      error,
    });
  }
}

/** The sale is saved and later sales are checked too: a failed check is logged, not thrown. */
async function checkSaleLossSafely(
  dependencies: OrderIntakeDependencies,
  source: OrderSource,
  sale: { orderId: string; order: MarketplaceOrder },
): Promise<void> {
  try {
    await dependencies.checkSaleLoss?.(sale);
  } catch (error) {
    logger.error("listing.sale_loss_check_failed", { ...source, orderId: sale.orderId, error });
  }
}

/**
 * The order as stored: the buyer's address, when the marketplace sent one, goes in encrypted
 * (docs/marketplaces/order-shipping-address.md); its fields are never logged.
 */
function incomingOrder(cipher: TokenCipher, order: ReadOrder) {
  const { shippingAddress, ...fields } = order;
  if (shippingAddress === undefined) {
    return fields;
  }
  return { ...fields, shippingAddressEnc: sealShippingAddress(cipher, shippingAddress) };
}

/**
 * The marketplace says the sale left after SellBridge cancelled its parcel for lateness and asked
 * the money back: the product goes to the buyer and the supplier is not paid, so the team tells
 * them. The order is saved either way, so a failed lookup is logged, not thrown.
 */
async function reportShippedAfterLateRefund(
  database: Database,
  sale: { orderId: string; tenantId: string; externalOrderId: string },
): Promise<void> {
  try {
    for (const parcel of await listRefundedLateParcels(database, sale.orderId)) {
      logger.error("asaas.late_parcel_shipped_after_refund", {
        reason: `O canal de venda informou que o pedido ${sale.externalOrderId} saiu depois que o SellBridge cancelou o envio por atraso. A devolução de ${formatCents(parcel.paidCents)} ao revendedor já foi pedida. Fale com o fornecedor e com o revendedor para acertar o pagamento.`,
        problemKey: parcel.paymentId,
        shipmentPaymentId: parcel.paymentId,
        shipmentId: parcel.shipmentId,
        supplierId: parcel.supplierId,
        tenantId: sale.tenantId,
        orderId: sale.orderId,
      });
    }
  } catch (error) {
    logger.error("asaas.late_parcel_check_failed", { orderId: sale.orderId, error });
  }
}

/** An order as read, with when the read began: news recorded after it is newer than the read. */
export type ReadOrder = MarketplaceOrder & { readAt?: Date };

/**
 * Saves an order the marketplace sent for the store, then asks for the stock sync and forward.
 * Null when the sale is not this store's to handle (`findSaleRefusal`): nothing is saved.
 */
export async function saveMarketplaceOrder(
  dependencies: OrderIntakeDependencies,
  store: { id: string; tenantId: string },
  order: ReadOrder,
  source: OrderSource,
): Promise<UpsertOrderResult | null> {
  const refusal = await findSaleRefusal(dependencies.database, {
    storeConnectionId: store.id,
    externalOrderId: order.externalOrderId,
    orderedAt: order.orderedAt,
  });
  if (refusal !== null) {
    logger.info("order.left_out", {
      ...source,
      tenantId: store.tenantId,
      storeConnectionId: store.id,
      externalOrderId: order.externalOrderId,
      refusal,
    });
    return null;
  }
  const result = await upsertMarketplaceOrder(
    dependencies.database,
    store.tenantId,
    store.id,
    incomingOrder(dependencies.cipher, order),
  );
  if (result.stockMoves > 0) {
    await requestStockSyncSafely(dependencies, source);
  }
  if (order.status === "shipped" || order.status === "delivered") {
    await reportShippedAfterLateRefund(dependencies.database, {
      orderId: result.orderId,
      tenantId: store.tenantId,
      externalOrderId: order.externalOrderId,
    });
  }
  if (order.status === "paid" && result.orderStatus === "paid") {
    await requestAutoForwardSafely(dependencies, {
      source,
      store,
      orderId: result.orderId,
      decidedAt: result.cancelRefusedAt,
    });
  }
  await checkSaleLossSafely(dependencies, source, { orderId: result.orderId, order });
  return result;
}
