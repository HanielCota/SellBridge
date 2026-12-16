import { payerFeeRatesOf } from "@sellbridge/payments/asaas";
import {
  NO_PAYER_FEE_RATES,
  resellerPriceCents,
  STANDARD_ASAAS_FEE_RATES,
  type PaymentFeeRates,
} from "@sellbridge/shared/payer-fee";
import type { OrderSupplierParcel } from "@sellbridge/database/repositories";
import { asaasContext, ownStockSupplierIds, receivingAccountsOf } from "./asaas.server";
import { parcelsPayerFeeCents } from "./reseller-order-fee";

/**
 * The payment fee rates of the account a supplier receives in now: its Asaas account's own table,
 * none on Mercado Pago (the supplier pays that fee), and Asaas's standard prices otherwise.
 */
async function feeRatesOfSupplier(supplierId: string, now: Date): Promise<PaymentFeeRates> {
  const accounts = await receivingAccountsOf(supplierId);
  if (accounts.receiving.provider === "mercado_pago") {
    return NO_PAYER_FEE_RATES;
  }
  const context = asaasContext();
  if (accounts.receiving.provider !== "asaas" || accounts.asaas === null || context === null) {
    return STANDARD_ASAAS_FEE_RATES;
  }
  return payerFeeRatesOf(context, accounts.asaas, now);
}

/** Suppliers read at once: each one is a handful of queries and maybe a call to Asaas. */
const SUPPLIER_LOOKUP_BATCH = 10;

/** Each supplier's rates, a few suppliers at a time. */
async function feeRatesInBatches(
  supplierIds: readonly string[],
  now: Date,
): Promise<Map<string, PaymentFeeRates>> {
  const bySupplier = new Map<string, PaymentFeeRates>();
  for (let start = 0; start < supplierIds.length; start += SUPPLIER_LOOKUP_BATCH) {
    const batch = supplierIds.slice(start, start + SUPPLIER_LOOKUP_BATCH);
    // Each batch waits for the one before, so a long list never opens every lookup at once.
    const rates = await Promise.all(batch.map(async (id) => feeRatesOfSupplier(id, now)));
    for (const [index, id] of batch.entries()) {
      bySupplier.set(id, rates[index] ?? STANDARD_ASAAS_FEE_RATES);
    }
  }
  return bySupplier;
}

/** The price a reseller pays for a supplier cost, the payment fee inside. */
export type ResellerPriceOf = (supplierId: string, costCents: number) => number;

/**
 * Prices supplier costs as resellers see them (Guilherme, 15/12/2026): every reseller screen shows
 * the cost with the payment fee inside, as the product's price. Each supplier is read once.
 */
export async function resellerPricing(supplierIds: Iterable<string>): Promise<ResellerPriceOf> {
  const now = new Date();
  const unique = [...new Set(supplierIds)];
  // The store's own stock is never paid for, so no payment fee goes on its cost.
  const ownStock = await ownStockSupplierIds(unique);
  const bySupplier = await feeRatesInBatches(
    unique.filter((id) => !ownStock.has(id)),
    now,
  );
  return (supplierId, costCents) => {
    if (ownStock.has(supplierId)) {
      return costCents;
    }
    return resellerPriceCents(costCents, bySupplier.get(supplierId) ?? STANDARD_ASAAS_FEE_RATES);
  };
}

interface PricedOrder<Item> {
  items: readonly Item[];
  supplierParcels: readonly OrderSupplierParcel[];
}

/**
 * One order as the reseller sees it: each line's unit cost with the payment fee inside, and the
 * fee its suppliers' parcels carry, the charged one once paid, else what the payment would ask
 * now. The money a screen counts from it then matches the payment card.
 */
export async function resellerOrderView<
  Item extends { supplierId: string | null; unitCostCents: number },
>(order: PricedOrder<Item>): Promise<{ items: Item[]; payerFeeCents: number }> {
  const supplierIds = [
    ...order.supplierParcels.map((parcel) => parcel.supplierId),
    ...order.items.flatMap((item) => (item.supplierId === null ? [] : [item.supplierId])),
  ];
  const priceOf = await resellerPricing(supplierIds);
  const items = order.items.map((item) =>
    item.supplierId === null
      ? item
      : { ...item, unitCostCents: priceOf(item.supplierId, item.unitCostCents) },
  );
  return { items, payerFeeCents: parcelsPayerFeeCents(order.supplierParcels, priceOf) };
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
