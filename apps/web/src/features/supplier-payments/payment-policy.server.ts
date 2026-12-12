import {
  openCheckoutUrl,
  type PayableShipment,
  type ShipmentPayment,
} from "@sellbridge/database/repositories";
import { SETTLED_FULFILLMENT_STATUSES } from "@sellbridge/shared/schemas";
import type { PaymentProviderName } from "@sellbridge/shared/payment-accounts";
import { isAsaasUsable, type ReceivingAccounts } from "./asaas.server";

const IN_REVIEW_MESSAGE =
  "O pagamento está em análise no Mercado Pago. Assim que ele confirmar, aparece aqui.";
const ASAAS_IN_REVIEW_MESSAGE =
  "O pagamento está em análise no Asaas. Assim que ele confirmar, aparece aqui.";

export function inReviewMessage(provider: PaymentProviderName | undefined): string {
  return provider === "asaas" ? ASAAS_IN_REVIEW_MESSAGE : IN_REVIEW_MESSAGE;
}

export const ALREADY_PAID_MESSAGE = "Este envio já foi pago. O valor está na conta do fornecedor.";
const ALREADY_PAID_PROTECTED_MESSAGE = "Este envio já foi pago. O valor está protegido no Asaas.";

/**
 * Asaas holds the money until the delivery: it is not in the supplier's account yet. A payment
 * split straight to the supplier's own Asaas account is, like a Mercado Pago one.
 */
export function alreadyPaidMessage(payment: ShipmentPayment | null | undefined): string {
  if (payment?.provider === "asaas" && !payment.directToSupplier) {
    return ALREADY_PAID_PROTECTED_MESSAGE;
  }
  return ALREADY_PAID_MESSAGE;
}

export const UNCHECKED_MESSAGE =
  "Não conseguimos conferir com o Mercado Pago agora. Tente de novo em alguns minutos.";

export const NO_ACCOUNT_MESSAGE =
  "Você ainda não precisa pagar: o fornecedor ainda não cadastrou onde recebe. Ele já pode preparar o pedido, e o botão para pagar aparece aqui quando a conta dele for aprovada.";

/**
 * Orders whose supplier may not be paid yet, or any more. An order can also go back to pending
 * after it was paid: Mercado Livre flags it for fraud review (`fraud_risk_detected`).
 */
const UNPAID_ORDER_MESSAGES: Readonly<Partial<Record<PayableShipment["orderStatus"], string>>> = {
  pending:
    "O pagamento do comprador neste pedido não está confirmado: ele ainda não pagou ou a loja está analisando a compra. Pague o fornecedor depois que a venda estiver paga.",
  cancelled: "Esta venda foi cancelada: não há o que pagar ao fornecedor por aqui.",
  returned: "Esta venda foi devolvida: não há o que pagar ao fornecedor por aqui.",
};

/** Why the reseller cannot pay this parcel here, or null when it can. */
export function checkoutRefusal(payable: PayableShipment, linked: boolean): string | null {
  if (payable.catalogKind === "seller") {
    return "Este envio é do seu próprio estoque: não há fornecedor para pagar.";
  }
  if (SETTLED_FULFILLMENT_STATUSES.includes(payable.status)) {
    return "Este envio já foi encerrado: não dá mais para pagar por aqui.";
  }
  const unpaidOrder = UNPAID_ORDER_MESSAGES[payable.orderStatus];
  if (unpaidOrder !== undefined) {
    return unpaidOrder;
  }
  if (payable.payment?.status === "in_process") {
    return inReviewMessage(payable.payment.provider);
  }
  if (payable.amountCents <= 0) {
    return "Este pedido não tem o valor do fornecedor. Fale com o suporte para acertar o valor.";
  }
  if (!linked) {
    return NO_ACCOUNT_MESSAGE;
  }
  return null;
}

/** Payments that already moved (or are moving) stay on the provider they started on. */
const STARTED_STATUSES: readonly ShipmentPayment["status"][] = [
  "in_process",
  "approved",
  "refunded",
  "charged_back",
];

/**
 * The provider of the parcel's payment when it started or its checkout is still open, else the
 * one the supplier receives through now (its choice, or the admin rule for new suppliers). An open
 * Asaas checkout no longer counts once its account cannot be charged through (Asaas or the
 * supplier's own-account option switched off, or the account no longer approved).
 */
export function providerOfParcel(
  payable: PayableShipment,
  accounts: ReceivingAccounts,
): PaymentProviderName | null {
  const { payment } = payable;
  if (payment !== null && STARTED_STATUSES.includes(payment.status)) {
    return payment.provider;
  }
  if (payment !== null && openCheckoutUrl(payment, new Date()) !== null) {
    if (payment.provider === "asaas" && !isAsaasUsable(accounts.asaas)) {
      return accounts.receiving.provider;
    }
    return payment.provider;
  }
  return accounts.receiving.provider;
}
