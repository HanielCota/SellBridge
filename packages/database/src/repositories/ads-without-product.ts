import { and, desc, eq, inArray, isNotNull, isNull, notExists, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orderItems, orders, orderShipments, storeConnections } from "../schema/index.ts";

export interface AdWithoutProduct {
  readonly id: string;
  readonly storeName: string;
  readonly marketplace: "shopee" | "mercado_livre";
  /** The ad's name as sold, without the colour and size the marketplace adds after " - ". */
  readonly adName: string;
  readonly waitingSales: number;
  /** The newest waiting sale: tying its product ties the ad's other waiting sales too. */
  readonly newestOrderId: string;
}

const MAX_ADS = 50;

/** The ad's own id: Shopee sends "item:model", one model per colour and size. */
const adId = sql<string>`split_part(${orderItems.externalListingId}, ':', 1)`;

/** "Kit Camiseta - Preto,M" → "Kit Camiseta"; a title with no variation stays as it is. */
export function adNameOfTitle(title: string): string {
  const separator = title.lastIndexOf(" - ");
  return separator === -1 ? title : title.slice(0, separator);
}

/**
 * Ads made outside SellBridge whose sales still wait for the reseller to tie a supplier product,
 * one row per ad, the ad with the most waiting sales first.
 */
export async function listAdsWithoutProduct(
  database: Database,
  tenantId: string,
): Promise<AdWithoutProduct[]> {
  const rows = await database
    .select({
      storeId: storeConnections.id,
      adId,
      storeName: storeConnections.shopName,
      marketplace: storeConnections.marketplace,
      title: sql<string>`min(${orderItems.title})`,
      waitingSales: sql<number>`count(distinct ${orders.id})::int`,
      newestOrderId: sql<string>`(array_agg(${orders.id} order by ${orders.orderedAt} desc))[1]`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(
      and(
        eq(orderItems.tenantId, tenantId),
        isNull(orderItems.supplierProductId),
        isNotNull(orderItems.externalListingId),
        inArray(storeConnections.marketplace, ["shopee", "mercado_livre"]),
        inArray(orders.status, ["pending", "paid"]),
        notExists(
          database
            .select({ id: orderShipments.id })
            .from(orderShipments)
            .where(eq(orderShipments.orderId, orders.id)),
        ),
      ),
    )
    .groupBy(storeConnections.id, storeConnections.shopName, storeConnections.marketplace, adId)
    .orderBy(desc(sql`count(distinct ${orders.id})`), sql`min(${orderItems.title})`)
    .limit(MAX_ADS);
  return rows.flatMap((row) =>
    row.marketplace === "shopee" || row.marketplace === "mercado_livre"
      ? [
          {
            id: `${row.storeId}:${row.adId}`,
            storeName: row.storeName,
            marketplace: row.marketplace,
            adName: adNameOfTitle(row.title),
            waitingSales: row.waitingSales,
            newestOrderId: row.newestOrderId,
          },
        ]
      : [],
  );
}
