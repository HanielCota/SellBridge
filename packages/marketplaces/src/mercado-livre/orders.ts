import { logger } from "@sellbridge/shared/logger";
import { marketplaceError } from "../errors.ts";
import { readableOrders } from "../readable-orders.ts";
import type { MarketplaceOrder, MarketplaceOrderBatch, StoreCredentials } from "../types.ts";
import { type MercadoLivreContext, requestJson } from "./client.ts";
import { readSellerShippingCents } from "./shipment-costs.ts";
import {
  type MercadoLivreOrder,
  orderSchema,
  ordersSearchSchema,
  sellerOrderSchema,
} from "./schemas.ts";

const ORDERS_PAGE_SIZE = 50;
/** Stops paginating order searches after this many results. */
const MAX_ORDERS_FETCHED = 1000;

const ORDER_STATUS_MAP: Record<string, MarketplaceOrder["status"]> = {
  confirmed: "pending",
  payment_required: "pending",
  payment_in_process: "pending",
  partially_paid: "pending",
  paid: "paid",
  partially_refunded: "paid",
  pending_cancel: "cancelled",
  cancelled: "cancelled",
  invalid: "cancelled",
};

/**
 * Mercado Livre's order status, read with the tags that change what we may do with it:
 * `fraud_risk_detected` means "do not ship", so the order is held as unpaid and never reaches
 * the supplier. Statuses from the gerenciamento-de-vendas table; an unknown one is held too.
 */
function orderStatus(raw: MercadoLivreOrder): MarketplaceOrder["status"] {
  const status = ORDER_STATUS_MAP[raw.status];
  if (status === undefined) {
    logger.warn("mercado_livre.unknown_order_status", {
      externalOrderId: String(raw.id),
      status: raw.status,
    });
    return "pending";
  }
  if (status === "paid" && raw.tags?.includes("fraud_risk_detected")) return "pending";
  return status;
}

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

/** Largest value of the integer cents columns the order is stored in. */
const MAX_STORED_CENTS = 2_147_483_647;

/** A total built from several lines (fee × quantity, refunds of several payments) must still fit. */
function storedCents(cents: number, field: string): number {
  if (cents > MAX_STORED_CENTS) {
    // A final answer, not a retryable failure: asking again returns the same order, and the
    // webhook job only stops retrying on a non-retryable marketplace error.
    throw marketplaceError(
      `Pedido do Mercado Livre com ${field} acima do armazenável: ${cents} centavos (máximo ${MAX_STORED_CENTS})`,
      { retryable: false },
    );
  }
  return cents;
}

/** Official "Provisões" docs: sale_fee is per unit; do not add fixed fees again. */
function feeCents(raw: MercadoLivreOrder): number {
  // Rounded once per line, not per unit: a fee with more than two decimals would otherwise
  // drift by up to half a cent times the quantity.
  const total = raw.order_items.reduce(
    (sum, line) => sum + toCents((line.sale_fee ?? 0) * line.quantity),
    0,
  );
  return storedCents(total, "fee");
}

/**
 * Each payment says how much of it went back (`transaction_amount_refunded`). No payments in the
 * payload means "not reported": the last known refund stays.
 */
function refundedCents(raw: MercadoLivreOrder): number | undefined {
  if (!raw.payments) return undefined;
  const total = raw.payments.reduce(
    (sum, payment) => sum + toCents(payment.transaction_amount_refunded ?? 0),
    0,
  );
  return storedCents(total, "refund");
}

type SoldItem = MercadoLivreOrder["order_items"][number]["item"];

/**
 * The ad and, on a classic ad with several sizes, the size sold, as Shopee's `item:model`: a
 * reseller's link to a catalog product is per size. Our own publications carry no variation.
 */
function soldAdId(item: SoldItem): string {
  if (item.variation_id === null || item.variation_id === undefined) {
    return item.id;
  }
  return `${item.id}:${item.variation_id}`;
}

export function mapMercadoLivreOrder(raw: MercadoLivreOrder): MarketplaceOrder {
  return {
    externalOrderId: String(raw.id),
    status: orderStatus(raw),
    totalCents: toCents(raw.total_amount),
    marketplaceFeeCents: feeCents(raw),
    refundedCents: refundedCents(raw),
    buyerName: raw.buyer?.nickname ?? null,
    packId: raw.pack_id === null || raw.pack_id === undefined ? null : String(raw.pack_id),
    orderedAt: new Date(raw.date_created),
    items: raw.order_items.map((line) => ({
      externalListingId: soldAdId(line.item),
      title: line.item.title,
      quantity: line.quantity,
      unitPriceCents: toCents(line.unit_price),
    })),
  };
}

async function fetchOrdersPage(
  context: MercadoLivreContext,
  page: { store: StoreCredentials; since: Date; offset: number },
) {
  const query = new URLSearchParams({
    seller: page.store.externalShopId,
    "order.date_created.from": page.since.toISOString(),
    // Oldest first: a read stopped at its limit continues from the last order it read.
    sort: "date_asc",
    offset: String(page.offset),
    limit: String(ORDERS_PAGE_SIZE),
  });
  return requestJson(context, {
    schema: ordersSearchSchema,
    path: `/orders/search?${query.toString()}`,
    init: { accessToken: page.store.accessToken },
  });
}

export async function listOrders(
  context: MercadoLivreContext,
  store: StoreCredentials,
  since: Date,
): Promise<MarketplaceOrderBatch> {
  const orders: MarketplaceOrder[] = [];
  for (let offset = 0; offset < MAX_ORDERS_FETCHED; offset += ORDERS_PAGE_SIZE) {
    const page = await fetchOrdersPage(context, { store, since, offset });
    orders.push(
      ...readableOrders(page.results, {
        schema: orderSchema,
        map: mapMercadoLivreOrder,
        event: "mercado_livre.order_skipped",
        channelOwner: "do Mercado Livre",
        externalShopId: store.externalShopId,
      }),
    );
    const total = page.paging?.total ?? 0;
    if (page.results.length === 0 || offset + ORDERS_PAGE_SIZE >= total) {
      return { orders, resumeFrom: null };
    }
  }
  return { orders, resumeFrom: orders.at(-1)?.orderedAt ?? null };
}

/**
 * The notification resource of an order known only by its number (the periodic order check).
 *
 * @throws {AppError} When the number is not Mercado Livre's all-digit order id.
 */
export function orderResource(externalOrderId: string): string {
  if (!/^\d{1,40}$/.test(externalOrderId)) {
    throw marketplaceError("Número de pedido do Mercado Livre inválido", { retryable: false });
  }
  return `/orders/${externalOrderId}`;
}

export async function fetchOrder(
  context: MercadoLivreContext,
  store: StoreCredentials,
  resource: string,
): Promise<MarketplaceOrder> {
  const match = /^\/?orders\/(\d+)$/.exec(resource);
  if (!match?.[1]) {
    // The resource comes from an unsigned notification: its text stays out of errors and alerts.
    throw marketplaceError("Recurso de pedido inválido: a notificação não aponta para um pedido", {
      retryable: false,
    });
  }
  const raw = await requestJson(context, {
    schema: sellerOrderSchema,
    path: `/orders/${match[1]}`,
    init: { accessToken: store.accessToken },
  });
  // The notification is unsigned and a buyer token can read its own purchases, so an order id
  // known to another seller must not land as a sale of this store (review 2026-10-27).
  if (String(raw.seller.id) !== store.externalShopId) {
    throw marketplaceError("Este pedido é de outra conta do Mercado Livre, não desta loja.", {
      retryable: false,
    });
  }
  const order = mapMercadoLivreOrder(raw);
  const shipmentId = raw.shipping?.id;
  if (shipmentId === null || shipmentId === undefined) {
    return order;
  }
  return {
    ...order,
    sellerShippingCents: await shippingCentsOrUnknown(context, store, shipmentId),
  };
}

/**
 * The shipping cost is read with every notification of the order, so a failed read only waits
 * for the next one: the sale itself is never held back by it.
 */
async function shippingCentsOrUnknown(
  context: MercadoLivreContext,
  store: StoreCredentials,
  shipmentId: string | number,
): Promise<number | undefined> {
  try {
    const cents = await readSellerShippingCents(context, store, String(shipmentId));
    return cents === null ? undefined : storedCents(cents, "shipping");
  } catch (error) {
    logger.warn("mercado_livre.shipping_cost_unread", {
      shipmentId: String(shipmentId),
      reason: error instanceof Error ? error.message : "unknown",
    });
    return undefined;
  }
}
