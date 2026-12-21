import { getFulfillmentDetail } from "@sellbridge/database/repositories";
import { openShippingAddress } from "@sellbridge/marketplaces";
import { orderLossCents } from "@/features/orders/order-loss";
import { supplierCostCents } from "@/features/orders/order-next-step";
import { resellerPricing } from "@/features/supplier-payments/reseller-price.server";
import { database } from "@/lib/server/database";
import { tokenCipher } from "@/lib/server/marketplaces";

/**
 * The operations dialog's order. The encrypted address never leaves the server: it is opened
 * only while the order still waits to be forwarded, to fill the forward form. Once the parcels
 * exist, the address they carry is the record and this one stays closed.
 */
export async function loadFulfillmentDetail(tenantId: string, orderId: string) {
  const detail = await getFulfillmentDetail(database, tenantId, orderId);
  const { shippingAddressEnc, ...order } = detail.order;
  const awaitsForwarding = detail.shipments.length === 0 && order.status === "paid";
  const marketplaceAddress = awaitsForwarding
    ? openShippingAddress(tokenCipher, shippingAddressEnc)
    : null;
  const priceOf = await resellerPricing(
    detail.items.flatMap((item) => (item.supplierId === null ? [] : [item.supplierId])),
  );
  const supplierPayCents = supplierCostCents(detail.items, priceOf);
  // Told before the order leaves: once forwarded, the money block of the order says it.
  const lossCents = awaitsForwarding
    ? orderLossCents({
        totalCents: order.totalCents,
        marketplaceFeeCents: order.marketplaceFeeCents,
        sellerShippingCents: order.sellerShippingCents,
        items: detail.items,
        supplierPayCents,
      })
    : null;
  return { ...detail, order: { ...order, marketplaceAddress }, supplierPayCents, lossCents };
}
