import { payerFeeRatesOf } from "@sellbridge/payments/asaas";
import {
  NO_PAYER_FEE_RATES,
  resellerPriceCents,
  STANDARD_ASAAS_FEE_RATES,
  type PaymentFeeRates,
} from "@sellbridge/shared/payer-fee";
import { asaasContext, receivingAccountsOf } from "./asaas.server";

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

/** The price a reseller pays for a supplier cost, the payment fee inside. */
export type ResellerPriceOf = (supplierId: string, costCents: number) => number;

/**
 * Prices supplier costs as resellers see them (Guilherme, 15/12/2026): every reseller screen shows
 * the cost with the payment fee inside, as the product's price. Each supplier is read once.
 */
export async function resellerPricing(supplierIds: Iterable<string>): Promise<ResellerPriceOf> {
  const now = new Date();
  const unique = [...new Set(supplierIds)];
  const rates = await Promise.all(unique.map(async (id) => feeRatesOfSupplier(id, now)));
  const bySupplier = new Map(unique.map((id, index) => [id, rates[index]]));
  return (supplierId, costCents) =>
    resellerPriceCents(costCents, bySupplier.get(supplierId) ?? STANDARD_ASAAS_FEE_RATES);
}

/**
 * The same order items with each unit cost as the reseller sees it, the payment fee inside; an
 * item of a listing that is not ours keeps its unknown cost.
 */
export async function withResellerItemPrices<
  Item extends { supplierId: string | null; unitCostCents: number },
>(items: readonly Item[]): Promise<Item[]> {
  const supplierIds = items.flatMap((item) => (item.supplierId === null ? [] : [item.supplierId]));
  if (supplierIds.length === 0) {
    return [...items];
  }
  const priceOf = await resellerPricing(supplierIds);
  return items.map((item) =>
    item.supplierId === null
      ? item
      : { ...item, unitCostCents: priceOf(item.supplierId, item.unitCostCents) },
  );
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
