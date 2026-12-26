import { resellerPricing as pricingFrom, type ResellerPriceOf } from "@sellbridge/payments/asaas";
import type { OrderSupplierParcel } from "@sellbridge/database/repositories";
import { asaasContext, ownStockSupplierIds, receivingAccountsOf } from "./asaas.server";
import { itemsWithParcelFee, parcelsPayerFeeCents } from "./reseller-order-fee";

export type { ResellerPriceOf } from "@sellbridge/payments/asaas";

/** What resellers pay for these suppliers' costs, read with the site's own accounts. */
export async function resellerPricing(supplierIds: Iterable<string>): Promise<ResellerPriceOf> {
  return pricingFrom(
    { asaas: asaasContext(), ownStockSupplierIds, receivingAccountsOf },
    supplierIds,
  );
}

interface PricedOrder<Item> {
  items: readonly Item[];
  supplierParcels: readonly OrderSupplierParcel[];
}

/**
 * One order as the reseller sees it: each line's unit cost with its share of its parcel's payment
 * fee, and the fee the parcels carry, the charged one once paid, else what the payment would ask
 * now. The lines and the money a screen counts from it then match the payment card.
 */
export async function resellerOrderView<
  Item extends { supplierId: string | null; unitCostCents: number },
>(order: PricedOrder<Item>): Promise<{ items: Item[]; payerFeeCents: number }> {
  const priceOf = await resellerPricing(order.supplierParcels.map((parcel) => parcel.supplierId));
  return {
    items: itemsWithParcelFee(order.items, order.supplierParcels, priceOf),
    payerFeeCents: parcelsPayerFeeCents(order.supplierParcels, priceOf),
  };
}

/** The same rows with each supplier cost replaced by the price the reseller pays for it. */
export async function withResellerPrices<Row extends { supplierId: string; costCents: number }>(
  rows: readonly Row[],
): Promise<Row[]> {
  if (rows.length === 0) {
    return [];
  }
  const priceOf = await resellerPricing(rows.map((row) => row.supplierId));
  return rows.map((row) => ({ ...row, costCents: priceOf(row.supplierId, row.costCents) }));
}
