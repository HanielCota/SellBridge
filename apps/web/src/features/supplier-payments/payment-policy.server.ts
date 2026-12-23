import {
  openCheckoutUrl,
  type PayableShipment,
  type ShipmentPayment,
} from "@sellbridge/database/repositories";
import { DISPATCHED_FULFILLMENT_STATUSES } from "@sellbridge/shared/schemas";
import type { PaymentProviderName } from "@sellbridge/shared/payment-accounts";
import {
  PAYABLE_FULFILLMENT_STATUSES,
  PAYABLE_ORDER_STATUSES,
  STARTED_PAYMENT_STATUSES,
} from "@sellbridge/shared/shipment-payments";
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

/** The parcel already left unpaid: the reseller owes it, but the supplier has nowhere to receive. */
const NO_ACCOUNT_AFTER_DISPATCH_MESSAGE =
  "Falta pagar este pacote, mas o fornecedor ainda não cadastrou onde recebe. O botão para pagar aparece aqui quando a conta dele for aprovada.";

/** Parcels that ended without reaching the buyer, or that the carrier could not deliver. */
const UNPAID_PARCEL_MESSAGES: Readonly<Partial<Record<PayableShipment["status"], string>>> = {
  cancelled: "Este envio foi cancelado: não há o que pagar ao fornecedor por aqui.",
  returned: "Este pacote foi devolvido: não há o que pagar ao fornecedor por aqui.",
  not_delivered:
    "A transportadora não conseguiu entregar este pacote. Espere para pagar: se ele for entregue, o botão volta a aparecer aqui.",
};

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

/** The supplier sent the parcel without being paid, on a sale that still stands. */
export function isOwedAfterDispatch(payable: PayableShipment): boolean {
  return (
    DISPATCHED_FULFILLMENT_STATUSES.includes(payable.status) &&
    PAYABLE_FULFILLMENT_STATUSES.includes(payable.status) &&
    PAYABLE_ORDER_STATUSES.includes(payable.orderStatus)
  );
}

/** Why the reseller cannot pay this parcel here, or null when it can. */
export function checkoutRefusal(payable: PayableShipment, linked: boolean): string | null {
  if (payable.catalogKind === "seller") {
    return "Este envio é do seu próprio estoque: não há fornecedor para pagar.";
  }
  const unpaidParcel = UNPAID_PARCEL_MESSAGES[payable.status];
  if (unpaidParcel !== undefined) {
    return unpaidParcel;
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
    return isOwedAfterDispatch(payable) ? NO_ACCOUNT_AFTER_DISPATCH_MESSAGE : NO_ACCOUNT_MESSAGE;
  }
  return null;
}

/**
 * The provider of the parcel's payment when it started (money that moved, or is moving, stays
 * there) or its checkout is still open, else the one the supplier receives through now (its
 * choice, or the admin rule for new suppliers). An open Asaas checkout no longer counts once its
 * account cannot be charged through (Asaas or the supplier's own-account option switched off, or
 * the account no longer approved).
 */
export function providerOfParcel(
  payable: PayableShipment,
  accounts: ReceivingAccounts,
): PaymentProviderName | null {
  const { payment } = payable;
  if (payment !== null && STARTED_PAYMENT_STATUSES.includes(payment.status)) {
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
