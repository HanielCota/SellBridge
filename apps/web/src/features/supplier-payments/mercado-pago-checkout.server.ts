import {
  releaseShipmentPaymentReservation,
  savePaymentPreference,
  type PayableShipment,
  type ShipmentPayment,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import { validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import {
  CHECKOUT_TTL_IN_MS,
  createMercadoPagoCheckout,
  isMercadoPagoError,
  PaymentAccountUnavailableError,
  reconcileShipmentPayment,
  supplierAccessToken,
  withSupplierAccount,
  type CheckoutRequest,
  type MercadoPagoContext,
} from "@sellbridge/payments/mercado-pago";
import { mercadoPagoNotificationUrl } from "./mercado-pago-accounts.server";
import { redirectCheckout, type SupplierCheckout } from "./supplier-checkout";
import { inReviewMessage, ALREADY_PAID_MESSAGE, UNCHECKED_MESSAGE } from "./payment-policy.server";
import { orderPageUrl, reserveParcel, refusedCheckout } from "./checkout-reservation.server";

const PROVIDER = "mercado_pago";

const RELINK_MESSAGE =
  "A conta de recebimento deste fornecedor precisa ser ligada de novo. Assim que ele ligar, o pagamento aparece aqui.";

/**
 * Before a new checkout, asks Mercado Pago about every payment of the parcel's earlier ones and
 * records them: one under review or approved blocks the new checkout, a rejected one frees it.
 * When Mercado Pago cannot answer, no new checkout opens, so a payment is never made twice.
 */
export async function settleEarlierCheckouts(
  context: MercadoPagoContext,
  account: SupplierPaymentAccount,
  payment: ShipmentPayment,
): Promise<void> {
  const settled = await reconcileBeforeCheckout(context, account, payment);
  if (settled?.status === "in_process") {
    throw validationError(inReviewMessage(payment.provider));
  }
  if (settled?.status === "approved") {
    throw validationError(ALREADY_PAID_MESSAGE);
  }
}

async function reconcileBeforeCheckout(
  context: MercadoPagoContext,
  account: SupplierPaymentAccount,
  payment: ShipmentPayment,
): Promise<ShipmentPayment | null> {
  try {
    return await reconcileShipmentPayment(context, { account, payment });
  } catch (error) {
    if (error instanceof PaymentAccountUnavailableError) {
      throw validationError(RELINK_MESSAGE);
    }
    if (isMercadoPagoError(error)) {
      logger.warn("mercado_pago.earlier_checkouts_unchecked", {
        shipmentPaymentId: payment.id,
        error,
      });
      throw validationError(UNCHECKED_MESSAGE);
    }
    throw error;
  }
}

/** The preference, created with the supplier's token; a failure frees the reserved parcel. */
async function createCheckout(
  context: MercadoPagoContext,
  account: SupplierPaymentAccount,
  input: { paymentId: string; checkout: Omit<CheckoutRequest, "externalReference"> },
) {
  try {
    const accessToken = await supplierAccessToken(context, account);
    return await withSupplierAccount(context, account, async () =>
      createMercadoPagoCheckout(context.settings, {
        accessToken,
        checkout: { ...input.checkout, externalReference: input.paymentId },
      }),
    );
  } catch (error) {
    await releaseShipmentPaymentReservation(database, input.paymentId);
    if (error instanceof PaymentAccountUnavailableError) {
      throw validationError(RELINK_MESSAGE);
    }
    throw error;
  }
}

/** Reserves the parcel, creates its checkout with the supplier's token and keeps it. */
export async function openNewCheckout(
  context: MercadoPagoContext,
  input: { payable: PayableShipment; account: SupplierPaymentAccount },
): Promise<SupplierCheckout> {
  const { payable, account } = input;
  const payment = await reserveParcel(payable, PROVIDER);
  if (payment === null) {
    return refusedCheckout(payable.shipmentId);
  }
  const expiresAt = new Date(Date.now() + CHECKOUT_TTL_IN_MS);
  const checkout = await createCheckout(context, account, {
    paymentId: payment.id,
    checkout: {
      title: `Pedido ${payable.externalOrderId} · ${payable.supplierName}`,
      amountCents: payment.amountCents,
      platformFeeCents: payment.platformFeeCents,
      returnUrl: orderPageUrl(payable.orderId, payable.shipmentId),
      notificationUrl: mercadoPagoNotificationUrl(),
      expiresAt,
    },
  });
  await saveOpenedCheckout(payment, { ...checkout, expiresAt });
  return redirectCheckout(checkout.checkoutUrl);
}

/** Keeps the checkout as the parcel's open one and in its history, with what it charges. */
async function saveOpenedCheckout(
  payment: ShipmentPayment,
  checkout: { preferenceId: string; checkoutUrl: string; expiresAt: Date },
): Promise<void> {
  await savePaymentPreference(database, {
    paymentId: payment.id,
    preferenceId: checkout.preferenceId,
    checkoutUrl: checkout.checkoutUrl,
    checkoutExpiresAt: checkout.expiresAt,
    amountCents: payment.amountCents,
    platformFeeCents: payment.platformFeeCents,
  });
  logger.info("mercado_pago.checkout_started", {
    shipmentPaymentId: payment.id,
    amountCents: payment.amountCents,
    platformFeeCents: payment.platformFeeCents,
  });
}
