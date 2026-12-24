import type { SupplierPaymentAccount } from "@sellbridge/database/repositories";
import type { ReceivingProvider } from "@sellbridge/shared/payment-accounts";
import {
  NO_PAYER_FEE_RATES,
  resellerPriceCents,
  STANDARD_ASAAS_FEE_RATES,
  type PaymentFeeRates,
} from "@sellbridge/shared/payer-fee";
import { payerFeeRatesOf } from "./account-fees.ts";
import type { AsaasContext } from "./context.ts";

/** Where the prices come from: the site and the worker each bring their own reads. */
export interface ResellerPricingSources {
  /** Null while protected payments are off. */
  readonly asaas: AsaasContext | null;
  readonly ownStockSupplierIds: (supplierIds: readonly string[]) => Promise<ReadonlySet<string>>;
  readonly receivingAccountsOf: (supplierId: string) => Promise<{
    readonly asaas: SupplierPaymentAccount | null;
    readonly receiving: ReceivingProvider;
  }>;
}

/**
 * The payment fee rates of the account a supplier receives in now: its Asaas account's own table,
 * none on Mercado Pago (the supplier pays that fee), and Asaas's standard prices otherwise.
 */
async function feeRatesOfSupplier(
  sources: ResellerPricingSources,
  supplierId: string,
  now: Date,
): Promise<PaymentFeeRates> {
  const accounts = await sources.receivingAccountsOf(supplierId);
  if (accounts.receiving.provider === "mercado_pago") {
    return NO_PAYER_FEE_RATES;
  }
  const context = sources.asaas;
  if (accounts.receiving.provider !== "asaas" || accounts.asaas === null || context === null) {
    return STANDARD_ASAAS_FEE_RATES;
  }
  return payerFeeRatesOf(context, accounts.asaas, now);
}

/** Suppliers read at once: each one is a handful of queries and maybe a call to Asaas. */
const SUPPLIER_LOOKUP_BATCH = 10;

/** Each supplier's rates, a few suppliers at a time. */
async function feeRatesInBatches(
  sources: ResellerPricingSources,
  supplierIds: readonly string[],
  now: Date,
): Promise<Map<string, PaymentFeeRates>> {
  const bySupplier = new Map<string, PaymentFeeRates>();
  for (let start = 0; start < supplierIds.length; start += SUPPLIER_LOOKUP_BATCH) {
    const batch = supplierIds.slice(start, start + SUPPLIER_LOOKUP_BATCH);
    // Each batch waits for the one before, so a long list never opens every lookup at once.
    const rates = await Promise.all(batch.map(async (id) => feeRatesOfSupplier(sources, id, now)));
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
export async function resellerPricing(
  sources: ResellerPricingSources,
  supplierIds: Iterable<string>,
): Promise<ResellerPriceOf> {
  const now = new Date();
  const unique = [...new Set(supplierIds)];
  // The store's own stock is never paid for, so no payment fee goes on its cost.
  const ownStock =
    unique.length === 0 ? new Set<string>() : await sources.ownStockSupplierIds(unique);
  const bySupplier = await feeRatesInBatches(
    sources,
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
