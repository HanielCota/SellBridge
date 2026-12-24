import type { Database } from "@sellbridge/database";
import { listOwnStockSupplierIds } from "@sellbridge/database/repositories";
import {
  asaasSettingsFrom,
  readReceivingAccounts,
  resellerPricing,
  type ResellerPriceOf,
  type ResellerPricingSources,
} from "@sellbridge/payments/asaas";
import { mercadoPagoSettingsFrom } from "@sellbridge/payments/mercado-pago";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import type { WorkerEnvironment } from "../environment.ts";

export type ReadResellerPricing = (supplierIds: Iterable<string>) => Promise<ResellerPriceOf>;

/** What resellers pay for a supplier cost, priced as the site prices it. */
export function createResellerPricingReader(
  database: Database,
  cipher: TokenCipher,
  environment: WorkerEnvironment,
): ReadResellerPricing {
  const settings = asaasSettingsFrom(environment);
  const switches = {
    mercadoPago: mercadoPagoSettingsFrom(environment) !== null,
    asaas: settings !== null,
    ownAsaasAccounts: environment.ASAAS_OWN_ACCOUNTS_ENABLED,
  };
  const sources: ResellerPricingSources = {
    asaas: settings === null ? null : { database, cipher, settings },
    ownStockSupplierIds: async (supplierIds) => listOwnStockSupplierIds(database, supplierIds),
    receivingAccountsOf: async (supplierId) =>
      readReceivingAccounts(database, switches, supplierId),
  };
  return async (supplierIds) => resellerPricing(sources, supplierIds);
}
