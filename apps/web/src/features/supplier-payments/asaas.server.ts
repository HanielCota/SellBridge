import {
  listOwnStockSupplierIds,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import {
  asaasSettingsFrom,
  isAsaasAccountUsable,
  isMercadoPagoAccountUsable,
  readReceivingAccounts,
  type AsaasContext,
  type PaymentSwitches,
  type ReceivingAccounts,
} from "@sellbridge/payments/asaas";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { tokenCipher } from "@/lib/server/marketplaces";
import { mercadoPagoSettings } from "./mercado-pago-accounts.server";

export const ASAAS_WEBHOOK_PATH = "/api/webhooks/asaas";

/** The web app's database, cipher and Asaas settings, or null while protected payments are off. */
export function asaasContext(): AsaasContext | null {
  const settings = asaasSettingsFrom(environment);
  if (settings === null) {
    return null;
  }
  return { database, cipher: tokenCipher, settings };
}

export function asaasWebhookUrl(): string {
  return new URL(ASAAS_WEBHOOK_PATH, environment.APP_URL).toString();
}

/** Who Asaas warns when its notices to SellBridge keep failing: the first platform owner. */
export function asaasNoticeEmail(): string | null {
  return environment.ADMIN_EMAILS[0] ?? null;
}

/**
 * Suppliers whose CNPJ already has an Asaas account may connect it with a key of theirs
 * (ASAAS_OWN_ACCOUNTS_ENABLED, option B decided on 02/12/2026).
 */
export function ownAsaasAccountsEnabled(): boolean {
  return environment.ASAAS_OWN_ACCOUNTS_ENABLED;
}

function paymentSwitches(): PaymentSwitches {
  return {
    mercadoPago: mercadoPagoSettings() !== null,
    asaas: asaasContext() !== null,
    ownAsaasAccounts: ownAsaasAccountsEnabled(),
  };
}

/** A Mercado Pago account SellBridge can charge through now. */
export function isMercadoPagoUsable(account: SupplierPaymentAccount | null): boolean {
  return isMercadoPagoAccountUsable(paymentSwitches(), account);
}

/** An Asaas account SellBridge can charge through now. */
export function isAsaasUsable(account: SupplierPaymentAccount | null): boolean {
  return isAsaasAccountUsable(paymentSwitches(), account);
}

export type { ReceivingAccounts } from "@sellbridge/payments/asaas";

/** The suppliers that are a store's own stock: they receive no payment at all. */
export async function ownStockSupplierIds(supplierIds: readonly string[]): Promise<Set<string>> {
  return listOwnStockSupplierIds(database, supplierIds);
}

/** Both of the supplier's accounts, its choice and the admin rule, read at once. */
export async function receivingAccountsOf(supplierId: string): Promise<ReceivingAccounts> {
  return readReceivingAccounts(database, paymentSwitches(), supplierId);
}
