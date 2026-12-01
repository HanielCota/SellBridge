import { getBillingAccount, requireBillingOwner } from "@sellbridge/database/repositories";
import {
  centsFromAsaasValue,
  isAsaasError,
  isPaidCharge,
  pixValidUntil,
  type AsaasBillingClient,
  type AsaasSubscriptionCharge,
} from "@sellbridge/payments/asaas";
import { notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { billingClient } from "./billing-config.server";
import type { BillingPayment } from "./billing-payment";

/**
 * A Pix charge is paid inside SellBridge with its code; any other charge, or a Pix whose code the
 * gateway does not give, keeps its gateway page, so the reseller can always pay.
 */
export async function billingPaymentOf(
  client: Pick<AsaasBillingClient, "getPixQrCode">,
  charge: AsaasSubscriptionCharge,
  description: string,
): Promise<BillingPayment> {
  const url = charge.invoiceUrl ?? null;
  if (charge.billingType !== "PIX") return { url };
  try {
    const code = await client.getPixQrCode(charge.id);
    return {
      url,
      pix: {
        paymentId: charge.id,
        amountCents: centsFromAsaasValue(charge.value),
        description,
        qrCodePngBase64: code.encodedImage,
        copyCode: code.payload,
        validUntil: pixValidUntil(code.expirationDate, charge.dueDate)?.toISOString() ?? null,
      },
    };
  } catch (error) {
    if (!isAsaasError(error)) throw error;
    logger.warn("billing.pix_code_unavailable", { status: error.status, codes: error.codes });
    return { url };
  }
}

/**
 * Whether the plan charge shown in the Pix window is paid. Only a charge of the account's own
 * subscriber is read; the plan itself is applied by the page's reading or the gateway's notice.
 */
export async function isBillingPixPaid(input: {
  tenantId: string;
  userId: string;
  paymentId: string;
}): Promise<{ paid: boolean }> {
  await requireBillingOwner(database, input.tenantId, input.userId);
  const account = await getBillingAccount(database, input.tenantId);
  const charge = await billingClient().getCharge(input.paymentId);
  if (account?.customerId == null || charge.customer !== account.customerId) {
    throw notFoundError(
      "Não encontramos esse pagamento. Abra o pagamento de novo pela Assinatura.",
    );
  }
  return { paid: isPaidCharge(charge) };
}
