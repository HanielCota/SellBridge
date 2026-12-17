import { notFoundError } from "@sellbridge/shared/errors";
import type { OrderFinanceInput } from "@sellbridge/shared/finance";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../client.ts";
import {
  categories,
  listingTargets,
  orderAdjustments,
  orderItems,
  orders,
  storeConnections,
  supplierProducts,
} from "../schema/index.ts";
import { sqlIntegerSchema } from "./sql/raw-values.ts";
import { sellerShippingOnce } from "./sql/seller-shipping.ts";
import type { Marketplace } from "./stores.ts";
import { orderPayerFeeSql } from "./sql/reseller-payment-fee.ts";

type OrderStatus = (typeof orders.$inferSelect)["status"];
type OrderAdjustmentType = (typeof orderAdjustments.$inferSelect)["type"];
type ListingTargetStatus = (typeof listingTargets.$inferSelect)["status"];

export interface OrderDetailItem {
  id: string;
  title: string;
  quantity: number;
  unitPriceCents: number;
  unitCostCents: number;
  /** Our listing that sold it; null when the item was not linked to one. */
  listingId: string | null;
  /** That listing's status in the order's store, and the ad's marketplace link, for "Ver anúncio". */
  listingStatus: ListingTargetStatus | null;
  listingUrl: string | null;
  productId: string | null;
  /** The catalog product's supplier; null for an item of a listing that is not ours. */
  supplierId: string | null;
  /** The catalog product's first photo and its category, for the item's thumbnail. */
  imageUrl: string | null;
  categoryName: string | null;
}

export interface OrderDetailAdjustment {
  id: string;
  type: OrderAdjustmentType;
  amountCents: number;
  reason: string | null;
  createdAt: Date;
}

/** One order as stored, with everything needed to compute its finances. */
export interface OrderDetail {
  id: string;
  externalOrderId: string;
  storeConnectionId: string;
  storeName: string;
  marketplace: Marketplace;
  status: OrderStatus;
  totalCents: number;
  marketplaceFeeCents: number;
  /**
   * What the seller paid to ship the sale, zero while the marketplace has not reported it; a
   * cart's shipping counts on its first sale only.
   */
  sellerShippingCents: number;
  buyerName: string | null;
  orderedAt: Date;
  /** When the order first counted as a sale; null while it never did. */
  paidAt: Date | null;
  deliveredAt: Date | null;
  /**
   * The payment fee the reseller pays the suppliers on top of the items: the charged one for a
   * paid parcel, the standard estimate for one still unpaid.
   */
  payerFeeCents: number;
  /** Each supplier's part of the order, for a screen that prices it by the supplier's own rates. */
  supplierParcels: OrderSupplierParcel[];
  items: OrderDetailItem[];
  adjustments: OrderDetailAdjustment[];
}

export interface OrderSupplierParcel {
  supplierId: string;
  /** The supplier's cost of its items, times their quantity, without any payment fee. */
  costCents: number;
  /** The payment fee charged when the parcel was paid; null while it is not paid. */
  paidFeeCents: number | null;
}

const parcelRowSchema = z.object({
  supplierId: z.string(),
  costCents: sqlIntegerSchema,
  paidFeeCents: sqlIntegerSchema.nullable(),
});

async function selectSupplierParcels(
  database: Database,
  tenantId: string,
  orderId: string,
): Promise<OrderSupplierParcel[]> {
  const rows = await database.execute(sql`
    select parcel.supplier_id as "supplierId", parcel.amount as "costCents", paid.fee as "paidFeeCents"
    from (
      select sp.supplier_id, sum(i.unit_cost_cents::bigint * i.quantity) as amount
      from order_items i
      join supplier_products sp on sp.id = i.supplier_product_id
      -- The store's own stock is never paid for: it has no payment fee.
      join suppliers su on su.id = sp.supplier_id and su.catalog_kind = 'supplier'
      where i.order_id = ${orderId} and i.tenant_id = ${tenantId}
      group by sp.supplier_id
    ) parcel
    left join lateral (
      select sum(p.payer_fee_cents) as fee
      from order_shipments s
      join shipment_payments p on p.shipment_id = s.id
      where s.order_id = ${orderId} and s.tenant_id = ${tenantId}
        and s.supplier_id = parcel.supplier_id and p.status = 'approved'
    ) paid on true
    order by parcel.supplier_id`);
  return z.array(parcelRowSchema).parse([...rows]);
}

async function selectOrder(database: Database, tenantId: string, orderId: string) {
  const [row] = await database
    .select({
      id: orders.id,
      externalOrderId: orders.externalOrderId,
      storeConnectionId: orders.storeConnectionId,
      storeName: storeConnections.shopName,
      marketplace: storeConnections.marketplace,
      status: orders.status,
      totalCents: orders.totalCents,
      marketplaceFeeCents: orders.marketplaceFeeCents,
      sellerShippingCents: sellerShippingOnce("orders").mapWith(Number),
      buyerName: orders.buyerName,
      orderedAt: orders.orderedAt,
      paidAt: orders.paidAt,
      deliveredAt: orders.deliveredAt,
      payerFeeCents: orderPayerFeeSql({
        id: sql`${orders.id}`,
        tenantId: sql`${orders.tenantId}`,
      }).mapWith(Number),
    })
    .from(orders)
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(and(eq(orders.tenantId, tenantId), eq(orders.id, orderId)))
    .limit(1);
  return row ?? null;
}

async function selectItems(database: Database, tenantId: string, orderId: string) {
  return database
    .select({
      id: orderItems.id,
      title: orderItems.title,
      quantity: orderItems.quantity,
      unitPriceCents: orderItems.unitPriceCents,
      unitCostCents: orderItems.unitCostCents,
      listingId: listingTargets.listingId,
      listingStatus: listingTargets.status,
      listingUrl: listingTargets.externalUrl,
      productId: orderItems.supplierProductId,
      supplierId: supplierProducts.supplierId,
      imageUrl: sql<string | null>`${supplierProducts.imageUrls}[1]`,
      categoryName: categories.name,
    })
    .from(orderItems)
    .leftJoin(listingTargets, eq(listingTargets.id, orderItems.listingTargetId))
    .leftJoin(supplierProducts, eq(supplierProducts.id, orderItems.supplierProductId))
    .leftJoin(categories, eq(categories.id, supplierProducts.categoryId))
    .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.orderId, orderId)))
    .orderBy(asc(orderItems.title), asc(orderItems.id));
}

async function selectAdjustments(database: Database, tenantId: string, orderId: string) {
  return database
    .select({
      id: orderAdjustments.id,
      type: orderAdjustments.type,
      amountCents: orderAdjustments.amountCents,
      reason: orderAdjustments.reason,
      createdAt: orderAdjustments.createdAt,
    })
    .from(orderAdjustments)
    .where(and(eq(orderAdjustments.tenantId, tenantId), eq(orderAdjustments.orderId, orderId)))
    .orderBy(asc(orderAdjustments.createdAt), asc(orderAdjustments.id));
}

/** One order of the tenant with its items and adjustments; not found for any other tenant. */
export async function getOrderDetail(
  database: Database,
  tenantId: string,
  orderId: string,
): Promise<OrderDetail> {
  const order = await selectOrder(database, tenantId, orderId);
  if (!order) {
    throw notFoundError(
      "Pedido não encontrado. Atualize a página e abra o pedido de novo pela lista.",
    );
  }
  const [items, adjustments, supplierParcels] = await Promise.all([
    selectItems(database, tenantId, orderId),
    selectAdjustments(database, tenantId, orderId),
    selectSupplierParcels(database, tenantId, orderId),
  ]);
  return { ...order, supplierParcels, items, adjustments };
}

/**
 * The order as `computeOrderFinance` reads it: an item without a catalog product came from a
 * listing that is not ours, so its cost is unknown (null), never zero.
 */
export function orderFinanceInput(order: OrderDetail): OrderFinanceInput {
  return {
    ...order,
    items: order.items.map((item) => ({
      quantity: item.quantity,
      knownUnitCostCents: item.productId === null ? null : item.unitCostCents,
    })),
  };
}
