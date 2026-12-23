import {
  canCancelTypedSale,
  getOrderPage,
  getReviewTarget,
  listReviewableOrders,
  listSupplierCredits,
  orderFinanceInput,
  saveSupplierReview,
} from "@sellbridge/database/repositories";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { computeOrderFinance } from "@sellbridge/shared/finance";
import { orderReviewSearchSchema, supplierReviewInputSchema } from "@sellbridge/shared/schemas";
import { canReviewOrder, REVIEW_WINDOW_DAYS } from "@sellbridge/shared/supplier-score";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { tenantMiddleware } from "@/lib/server/middleware";
import { resellerOrderView } from "@/features/supplier-payments/reseller-price.server";
import { marketplaceOrderUrl } from "./marketplace-order-url";
import { reviewableSince } from "./review-window";

/** Orders of the tenant split by supplier, with their review and whether it can still change. */
export const listOrderReviews = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(orderReviewSearchSchema)
  .handler(async ({ context, data }) => {
    const now = new Date();
    const page = await listReviewableOrders(database, context.tenantId, {
      filters: { filter: data.review, search: data.query, reviewableSince: reviewableSince(now) },
      pagination: { page: data.page, pageSize: data.pageSize },
    });
    return {
      ...page,
      items: page.items.map((row) => ({ ...row, canReview: canReviewOrder(row, now) })),
    };
  });

export const saveSupplierReviewFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(supplierReviewInputSchema)
  .handler(async ({ context, data }) => {
    const target = await getReviewTarget(database, context.tenantId, data);
    if (!target) {
      throw notFoundError(
        "Pedido não encontrado. Atualize a página e abra o pedido de novo pela lista.",
      );
    }
    if (!canReviewOrder(target)) {
      throw conflictError(
        `Só dá para avaliar pedidos entregues nos últimos ${REVIEW_WINDOW_DAYS} dias`,
      );
    }
    await saveSupplierReview(database, context.tenantId, data);
    return { ok: true };
  });

/** Everything the order page shows, for one order of the tenant (not found for any other). */
export const getOrderPageFn = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(z.object({ orderId: z.uuid() }))
  .handler(async ({ context, data }) => {
    const [page, cancellable] = await Promise.all([
      getOrderPage(database, context.tenantId, data.orderId, { now: new Date() }),
      canCancelTypedSale(database, context.tenantId, data.orderId),
    ]);
    const supplierCredits =
      page.order.status === "returned"
        ? await listSupplierCredits(database, context.tenantId, [page.order.id])
        : [];
    // The money counts the stored costs with the fee the payment card asks; the lines show the price.
    const view = await resellerOrderView(page.order);
    const order = { ...page.order, payerFeeCents: view.payerFeeCents };
    return {
      ...page,
      cancellable,
      order: { ...order, items: view.items },
      finance: computeOrderFinance(orderFinanceInput(order)),
      supplierCredits,
      marketplaceUrl: marketplaceOrderUrl(page.order.marketplace, page.order.externalOrderId),
    };
  });
