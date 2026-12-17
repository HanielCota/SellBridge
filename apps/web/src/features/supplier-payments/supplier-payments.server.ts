import {
  disconnectSupplierPaymentAccount,
  findPayableShipment,
  findSupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import { notFoundError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { PAYMENT_FEE_BASIS_POINTS } from "@sellbridge/shared/shipment-payments";
import { database } from "@/lib/server/database";
import { syncMercadoPagoPayment } from "@sellbridge/payments/mercado-pago";
import { mercadoPagoContext, mercadoPagoSettings } from "./mercado-pago-accounts.server";
import { paymentAccountOwnerRefusal, type PaymentAccountActor } from "./mercado-pago-connection";
import { receivingAccountsOf } from "./asaas.server";
import { refreshAsaasParcel } from "./asaas-checkout.server";
import { loadResellerSupplierPayment } from "./payment-view.server";

const PROVIDER = "mercado_pago";

/** The supplier's receiving page: whether paying here is on and how the account stands. */
export async function loadPaymentAccount(supplierId: string) {
  const settings = mercadoPagoSettings();
  const account = await findSupplierPaymentAccount(database, { supplierId, provider: PROVIDER });
  return {
    available: settings !== null,
    status: account?.status ?? "none",
    connectedAt: account?.connectedAt.toISOString() ?? null,
    updatedAt: account?.updatedAt.toISOString() ?? null,
    feeBasisPoints: PAYMENT_FEE_BASIS_POINTS,
  };
}

/** Unlinks the supplier's account; only the supplier itself, never a team visit. */
export async function unlinkPaymentAccount(input: {
  supplierId: string;
  actor: PaymentAccountActor;
}): Promise<{ unlinked: boolean }> {
  const refusal = paymentAccountOwnerRefusal(input.actor);
  if (refusal !== null) {
    throw validationError(refusal);
  }
  const unlinked = await disconnectSupplierPaymentAccount(database, {
    supplierId: input.supplierId,
    provider: PROVIDER,
  });
  logger.info("mercado_pago.account_unlinked", { supplierId: input.supplierId });
  return { unlinked };
}

/** The reseller is back from Asaas's page: its charges are read back before showing the badge. */
export async function confirmAsaasPaymentReturn(input: { tenantId: string; shipmentId: string }) {
  const payable = await findPayableShipment(database, input);
  if (payable === null) {
    throw notFoundError("Envio não encontrado. Atualize a página do pedido e tente de novo.");
  }
  const accounts = await receivingAccountsOf(payable.supplierId);
  await refreshAsaasParcel({ ...input, account: accounts.asaas });
  return loadResellerSupplierPayment(input);
}

/**
 * The reseller is back from the checkout with the payment's id: it is read from Mercado Pago
 * right away, so the badge does not wait for the notice (which never reaches a local server).
 */
export async function confirmSupplierPaymentReturn(input: {
  tenantId: string;
  shipmentId: string;
  providerPaymentId: string;
}) {
  const context = mercadoPagoContext();
  const payable = await findPayableShipment(database, input);
  if (payable === null) {
    throw notFoundError("Envio não encontrado. Atualize a página do pedido e tente de novo.");
  }
  if (context === null || payable.payment === null) {
    return loadResellerSupplierPayment(input);
  }
  const account = await findSupplierPaymentAccount(database, {
    supplierId: payable.supplierId,
    provider: PROVIDER,
  });
  if (account !== null && account.status === "connected") {
    const result = await syncMercadoPagoPayment(context, {
      account,
      providerPaymentId: input.providerPaymentId,
      expectedPaymentId: payable.payment.id,
    });
    if (result.kind === "ignored") {
      logger.warn("mercado_pago.return_ignored", { reason: result.reason });
    }
  }
  return loadResellerSupplierPayment(input);
}
export { checkoutRefusal } from "./payment-policy.server";
export {
  supplierPaymentBadges,
  loadResellerSupplierPayment,
  resellerPaymentDueParcels,
} from "./payment-view.server";
export { startSupplierCheckout } from "./checkout-service.server";
