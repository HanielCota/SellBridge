import {
  findPayableShipment,
  openCheckoutUrl,
  reopenShipmentCheckout,
  type PayableShipment,
  type ShipmentPayment,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import { notFoundError, validationError } from "@sellbridge/shared/errors";
import { type SupplierPayMethod } from "@sellbridge/shared/shipment-payments";
import { database } from "@/lib/server/database";
import { mercadoPagoContext } from "./mercado-pago-accounts.server";
import type { PaymentProviderName } from "@sellbridge/shared/payment-accounts";
import { receivingAccountsOf, type ReceivingAccounts } from "./asaas.server";
import {
  asaasPayOptions,
  leaveAsaasCharges,
  openAsaasCheckout,
  refuseBelowAsaasMinimum,
} from "./asaas-checkout.server";
import { redirectCheckout, type SupplierCheckout } from "./supplier-checkout";
import {
  providerOfParcel,
  checkoutRefusal,
  NO_ACCOUNT_MESSAGE,
  UNCHECKED_MESSAGE,
} from "./payment-policy.server";
import { orderPageUrl, reserveParcel, refusedCheckout } from "./checkout-reservation.server";
import { openNewCheckout, settleEarlierCheckouts } from "./mercado-pago-checkout.server";

/** The parcel, the provider it is paid through and that provider's account, or why not here. */
async function payableWithAccount(input: { tenantId: string; shipmentId: string }) {
  const payable = await findPayableShipment(database, input);
  if (payable === null) {
    throw notFoundError("Envio não encontrado. Atualize a página do pedido e tente de novo.");
  }
  const accounts = await receivingAccountsOf(payable.supplierId);
  const provider = providerOfParcel(payable, accounts);
  const account = provider === null ? null : strategies[provider].account(accounts);
  const refusal = checkoutRefusal(payable, provider !== null && account?.status === "connected");
  if (refusal !== null || account === null || provider === null) {
    throw validationError(refusal ?? NO_ACCOUNT_MESSAGE);
  }
  return { payable, account, provider, accounts };
}

interface CheckoutStrategy {
  account(accounts: ReceivingAccounts): SupplierPaymentAccount | null;
  reconcile(
    payment: ShipmentPayment,
    accounts: ReceivingAccounts,
    next: PaymentProviderName,
  ): Promise<void>;
  open(input: {
    tenantId: string;
    payable: PayableShipment;
    account: SupplierPaymentAccount;
    payMethod: SupplierPayMethod;
  }): Promise<SupplierCheckout>;
}

const strategies: Record<PaymentProviderName, CheckoutStrategy> = {
  asaas: {
    account: (accounts) => accounts.asaas,
    async reconcile(payment, accounts, next) {
      // Reusing Asaas reconciles during opening. A provider switch must settle the old charge first.
      if (next !== "asaas") await leaveAsaasCharges({ account: accounts.asaas, payment });
    },
    open: openNewAsaasCheckout,
  },
  mercado_pago: {
    account: (accounts) => accounts.mercadoPago,
    async reconcile(payment, accounts) {
      if (payment.preferenceId === null) return;
      const context = mercadoPagoContext();
      if (context === null || accounts.mercadoPago === null)
        throw validationError(UNCHECKED_MESSAGE);
      await settleEarlierCheckouts(context, accounts.mercadoPago, payment);
    },
    async open({ payable, account }) {
      const context = mercadoPagoContext();
      if (context === null)
        throw validationError("O pagamento pelo Mercado Pago ainda não está disponível.");
      return openNewCheckout(context, { payable, account });
    },
  },
};

/**
 * Starts the checkout for a parcel, in the supplier's account, with SellBridge's fee. On Asaas the
 * charge asks only the method the reseller picked; the hidden Mercado Pago path ignores it.
 *
 * @throws When the parcel cannot be paid here (see `checkoutRefusal`) or is already paid.
 */
export async function startSupplierCheckout(input: {
  tenantId: string;
  shipmentId: string;
  payMethod: SupplierPayMethod;
  impersonatedBy: string | null;
}): Promise<SupplierCheckout> {
  if (input.impersonatedBy !== null) {
    throw validationError("Durante a visita da equipe não dá para pagar o fornecedor.");
  }
  const { payable, account, provider, accounts } = await payableWithAccount(input);
  const payment = payable.payment;
  const open = openCheckoutUrl(payment, new Date());
  if (payment !== null) {
    if (open !== null && payment.provider === "mercado_pago" && provider === payment.provider) {
      return redirectCheckout(open);
    }
    await strategies[payment.provider].reconcile(payment, accounts, provider);
    if (open !== null && payment.preferenceId !== null) {
      await reopenShipmentCheckout(database, {
        paymentId: payment.id,
        preferenceId: payment.preferenceId,
      });
    }
  }
  return strategies[provider].open({
    tenantId: input.tenantId,
    payable,
    account,
    payMethod: input.payMethod,
  });
}

/** Reserves the parcel for Asaas and opens (or reuses) its charge in the supplier's account. */
async function openNewAsaasCheckout(input: {
  tenantId: string;
  payable: PayableShipment;
  account: SupplierPaymentAccount;
  payMethod: SupplierPayMethod;
}): Promise<SupplierCheckout> {
  refuseBelowAsaasMinimum(input.payable);
  const options = await asaasPayOptions(input.account, input.payable.amountCents);
  const payment = await reserveParcel(input.payable, "asaas", options?.[input.payMethod].feeCents);
  if (payment === null) {
    return refusedCheckout(input.payable.shipmentId);
  }
  const successUrl = new URL(orderPageUrl(input.payable.orderId, input.payable.shipmentId));
  successUrl.searchParams.set("pagamento", "asaas");
  return openAsaasCheckout({
    tenantId: input.tenantId,
    payable: input.payable,
    account: input.account,
    payment,
    payMethod: input.payMethod,
    successUrl: successUrl.toString(),
  });
}
