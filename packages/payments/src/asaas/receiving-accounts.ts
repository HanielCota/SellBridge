import type { Database } from "@sellbridge/database";
import {
  countConfirmedDeliveries,
  findSupplierPaymentAccount,
  findSupplierPaymentChoice,
  getNewSupplierRule,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import {
  receivingProviderFor,
  type NewSupplierRule,
  type PaymentProviderName,
  type ReceivingProvider,
} from "@sellbridge/shared/payment-accounts";

/** Which payment providers SellBridge can charge through now, from the app's settings. */
export interface PaymentSwitches {
  readonly mercadoPago: boolean;
  readonly asaas: boolean;
  /** Suppliers may connect an Asaas account of their own (ASAAS_OWN_ACCOUNTS_ENABLED). */
  readonly ownAsaasAccounts: boolean;
}

/** A Mercado Pago account SellBridge can charge through now. */
export function isMercadoPagoAccountUsable(
  switches: PaymentSwitches,
  account: SupplierPaymentAccount | null,
): boolean {
  return switches.mercadoPago && account?.status === "connected";
}

/**
 * An Asaas account SellBridge can charge through now: a subaccount approved by Asaas and
 * protected, or a supplier's own account connected with its key, while that option is on.
 */
export function isAsaasAccountUsable(
  switches: PaymentSwitches,
  account: SupplierPaymentAccount | null,
): boolean {
  if (!switches.asaas || account?.status !== "connected") {
    return false;
  }
  const allowed = account.ownAccount ? switches.ownAsaasAccounts : true;
  return allowed && account.reviewStatus === "approved";
}

export interface ReceivingAccounts {
  readonly mercadoPago: SupplierPaymentAccount | null;
  readonly asaas: SupplierPaymentAccount | null;
  readonly choice: PaymentProviderName | null;
  readonly rule: NewSupplierRule;
  readonly confirmedDeliveries: number;
  /** Where a new payment to this supplier goes now, or why it cannot be paid here. */
  readonly receiving: ReceivingProvider;
}

/** Both of the supplier's accounts, its choice and the admin rule, read at once. */
export async function readReceivingAccounts(
  database: Database,
  switches: PaymentSwitches,
  supplierId: string,
): Promise<ReceivingAccounts> {
  const [mercadoPago, asaas, choice, rule, confirmedDeliveries] = await Promise.all([
    findSupplierPaymentAccount(database, { supplierId, provider: "mercado_pago" }),
    findSupplierPaymentAccount(database, { supplierId, provider: "asaas" }),
    findSupplierPaymentChoice(database, supplierId),
    getNewSupplierRule(database),
    countConfirmedDeliveries(database, supplierId),
  ]);
  const receiving = receivingProviderFor({
    mercadoPagoUsable: isMercadoPagoAccountUsable(switches, mercadoPago),
    asaasUsable: isAsaasAccountUsable(switches, asaas),
    choice,
    rule,
    confirmedDeliveries,
  });
  return { mercadoPago, asaas, choice, rule, confirmedDeliveries, receiving };
}
