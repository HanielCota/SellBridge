import {
  findBillingHolder,
  findBillingOwnerEmail,
  findPayableShipment,
  type BillingHolder,
  type PayableShipment,
  type ShipmentPayment,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import {
  AsaasAccountUnavailableError,
  type AsaasError,
  closeAsaasChargesBeforeSwitch,
  isAsaasError,
  openAsaasCharge,
  payAsaasChargeByCard,
  payerFeeRatesOf,
  type CardPaymentOutcome,
  readAsaasPixCode,
  reconcileAsaasParcel,
  type AsaasCardHolder,
  type AsaasPayer,
} from "@sellbridge/payments/asaas";
import { validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { formatCents } from "@sellbridge/shared/money";
import { payerFeeCents, type PaymentFeeRates } from "@sellbridge/shared/payer-fee";
import type { SupplierPayMethod } from "@sellbridge/shared/shipment-payments";
import { database } from "@/lib/server/database";
import { asaasContext } from "./asaas.server";
import type { CardFormValues, CardHolderContact } from "./card-form";
import type { SupplierCheckout } from "./supplier-checkout";

const UNCHECKED_MESSAGE =
  "Não conseguimos conferir com o Asaas agora. Tente de novo em alguns minutos.";
const ACCOUNT_MESSAGE =
  "A conta de recebimento deste fornecedor está com problema no Asaas. Assim que ele resolver, o pagamento aparece aqui.";
const ALREADY_PAID_MESSAGE = "Este envio já foi pago. O valor está protegido até a entrega.";

/** Asaas refuses a charge under R$ 5,00 for Pix, card and boleto alike (sandbox, 04/12/2026). */
export const ASAAS_MINIMUM_CHARGE_CENTS = 500;

/**
 * A parcel under Asaas's minimum can never be charged there: nothing is reserved or asked, and
 * the team sees it on the problems page. The reseller keeps the usual message.
 *
 * @throws {AppError} Always, for a parcel under the minimum.
 */
export function refuseBelowAsaasMinimum(payable: PayableShipment): void {
  if (payable.amountCents >= ASAAS_MINIMUM_CHARGE_CENTS) {
    return;
  }
  logger.error("asaas.supplier_payment_below_minimum", {
    reason: `O envio do pedido ${payable.externalOrderId} (${payable.supplierName}) custa ${formatCents(payable.amountCents)}, abaixo do mínimo de ${formatCents(ASAAS_MINIMUM_CHARGE_CENTS)} do Asaas: a revendedora não consegue pagar pelo SellBridge. Combine o pagamento com ela e o fornecedor.`,
    problemKey: payable.shipmentId,
    shipmentId: payable.shipmentId,
    supplierId: payable.supplierId,
    amountCents: payable.amountCents,
  });
  throw validationError(UNCHECKED_MESSAGE);
}

/**
 * Asaas refused the charge for what was sent (a 400): trying again sends the same, so the team is
 * told with Asaas's own words. The reseller keeps the usual message.
 */
function reportRefusedCharge(payable: PayableShipment, error: AsaasError): void {
  const said = error.issues.length > 0 ? error.issues.join(" ") : "sem motivo informado.";
  logger.error("asaas.supplier_payment_refused", {
    reason: `O Asaas recusou a cobrança do pedido ${payable.externalOrderId} (${formatCents(payable.amountCents)}): ${said} A revendedora cai na mesma recusa até o motivo ser resolvido.`,
    problemKey: payable.shipmentId,
    shipmentId: payable.shipmentId,
    supplierId: payable.supplierId,
    status: error.status,
    codes: error.codes,
    path: error.path,
  });
}

/**
 * Asaas asked to wait (too many requests on the supplier's account): nothing was charged and the
 * same payment works again later, so the team is told it is a wait, not a refusal.
 */
function reportRateLimitedCharge(payable: PayableShipment, error: AsaasError): void {
  logger.error("asaas.supplier_payment_rate_limited", {
    reason: `O Asaas pediu para esperar antes de cobrar o pedido ${payable.externalOrderId} (${formatCents(payable.amountCents)}): a conta do fornecedor ${payable.supplierName} recebeu consultas demais. Nada foi cobrado. A revendedora pode tentar de novo em alguns minutos; se continuar, o limite de consultas do Asaas desta conta acabou e volta em até 12 horas.`,
    problemKey: payable.shipmentId,
    shipmentId: payable.shipmentId,
    supplierId: payable.supplierId,
    status: error.status,
    codes: error.codes,
    path: error.path,
  });
}

/** What the reseller pays for a parcel by one method, in cents: the products plus that fee. */
export interface PayOption {
  readonly feeCents: number;
  readonly totalCents: number;
}

export type PayOptions = Readonly<Record<SupplierPayMethod, PayOption>>;

function payOptionOf(
  amountCents: number,
  method: SupplierPayMethod,
  rates: PaymentFeeRates,
): PayOption {
  const feeCents = payerFeeCents(amountCents, method, rates);
  return { feeCents, totalCents: amountCents + feeCents };
}

/**
 * What the reseller pays by Pix and by card, with the fee of the supplier's Asaas account added
 * on top of the products (Guilherme, 08/12/2026); null while Asaas is not set up.
 */
export async function asaasPayOptions(
  account: SupplierPaymentAccount,
  amountCents: number,
): Promise<PayOptions | null> {
  const context = asaasContext();
  if (context === null) {
    return null;
  }
  const rates = await payerFeeRatesOf(context, account, new Date());
  return {
    PIX: payOptionOf(amountCents, "PIX", rates),
    CREDIT_CARD: payOptionOf(amountCents, "CREDIT_CARD", rates),
  };
}

/** Who pays, as Asaas registers it: the reseller's company when it has one, else the person. */
async function payerOf(tenantId: string): Promise<AsaasPayer> {
  const holder = await findBillingHolder(database, tenantId);
  if (holder === null) {
    throw validationError(
      "Complete seus dados de cobrança (nome e CPF) em Configurações para pagar o fornecedor.",
    );
  }
  if (holder.company !== null) {
    return { tenantId, name: holder.company.companyName, cpfCnpj: holder.company.cnpj };
  }
  return { tenantId, name: holder.fullName, cpfCnpj: holder.cpf };
}

/** Like `friendly`, but never logs Asaas's descriptions: on the card path they may echo the card. */
function cardFriendly(error: unknown): Error {
  if (isAsaasError(error)) {
    logger.warn("asaas.card_payment_failed", { status: error.status, codes: error.codes });
    // The card may have gone through before the answer was lost: never invite a blind retry.
    return validationError(error.outcomeUnknown ? CARD_UNCONFIRMED_MESSAGE : UNCHECKED_MESSAGE);
  }
  return friendly(error);
}

function friendly(error: unknown, payable?: PayableShipment): Error {
  if (error instanceof AsaasAccountUnavailableError) {
    return validationError(ACCOUNT_MESSAGE);
  }
  if (isAsaasError(error) && error.rateLimited && payable !== undefined) {
    reportRateLimitedCharge(payable, error);
    return validationError(UNCHECKED_MESSAGE);
  }
  if (isAsaasError(error) && error.status === 400 && payable !== undefined) {
    reportRefusedCharge(payable, error);
    return validationError(UNCHECKED_MESSAGE);
  }
  if (isAsaasError(error)) {
    // The error itself logs only its message: Asaas's reason lives in its own fields.
    logger.warn("asaas.checkout_failed", {
      error,
      status: error.status,
      codes: error.codes,
      issues: error.issues,
    });
    return validationError(UNCHECKED_MESSAGE);
  }
  if (error instanceof Error) {
    return error;
  }
  return new Error(String(error));
}

/**
 * Opens (or reuses) the Asaas charge of a parcel just reserved, asking only the method the reseller
 * picked. Both are paid inside SellBridge: Pix with the charge's QR code, card on SellBridge's
 * own form (see `payAsaasParcelByCard`).
 *
 * @throws When the reseller's billing data is missing, the supplier account is unusable, Asaas
 * cannot be reached, or a paid charge already exists.
 */
export async function openAsaasCheckout(input: {
  tenantId: string;
  payable: PayableShipment;
  account: SupplierPaymentAccount;
  payment: ShipmentPayment;
  payMethod: SupplierPayMethod;
  successUrl: string;
}): Promise<SupplierCheckout> {
  const context = asaasContext();
  if (context === null) {
    throw validationError("O pagamento protegido pelo Asaas ainda não está disponível.");
  }
  const payer = await payerOf(input.tenantId);
  const chargedCents = input.payment.amountCents + input.payment.payerFeeCents;
  try {
    const opening = await openAsaasCharge(context, {
      account: input.account,
      payment: input.payment,
      payer,
      payMethod: input.payMethod,
      description: `Pedido ${input.payable.externalOrderId} · ${input.payable.supplierName}`,
      successUrl: input.successUrl,
      now: new Date(),
    });
    if (opening.kind === "already_paid") {
      throw validationError(ALREADY_PAID_MESSAGE);
    }
    if (input.payMethod === "CREDIT_CARD") {
      // The card is typed on SellBridge's own form and charged on this open charge.
      return { kind: "card", amountCents: chargedCents };
    }
    const code = await readAsaasPixCode(context, {
      account: input.account,
      chargeId: opening.chargeId,
      dueDate: opening.dueDate,
    });
    return {
      kind: "pix",
      amountCents: chargedCents,
      pix: {
        qrCodePngBase64: code.qrCodePngBase64,
        copyCode: code.copyCode,
        validUntil: code.validUntil === null ? null : code.validUntil.toISOString(),
      },
    };
  } catch (error) {
    throw friendly(error, input.payable);
  }
}

/**
 * Before a parcel that started on Asaas is charged through Mercado Pago: a paid Asaas charge
 * blocks it, unpaid ones are removed. Asaas unreachable refuses, so nothing is paid twice.
 */
export async function leaveAsaasCharges(input: {
  account: SupplierPaymentAccount | null;
  payment: ShipmentPayment;
}): Promise<void> {
  const context = asaasContext();
  if (context === null || input.account === null) {
    throw validationError(UNCHECKED_MESSAGE);
  }
  try {
    const outcome = await closeAsaasChargesBeforeSwitch(context, {
      account: input.account,
      payment: input.payment,
      reason: "switch",
    });
    if (outcome === "paid") {
      throw validationError(ALREADY_PAID_MESSAGE);
    }
  } catch (error) {
    throw friendly(error);
  }
}

/**
 * The reseller is back from Asaas's page: the parcel's charges are read back right away, so the
 * badge does not wait for the notice.
 */
export async function refreshAsaasParcel(input: {
  tenantId: string;
  shipmentId: string;
  account: SupplierPaymentAccount | null;
}): Promise<void> {
  const context = asaasContext();
  const payable = await findPayableShipment(database, input);
  const payment = payable?.payment ?? null;
  if (context === null || input.account === null || payment?.provider !== "asaas") {
    return;
  }
  try {
    await reconcileAsaasParcel(context, { account: input.account, payment });
  } catch (error) {
    logger.warn("asaas.return_unchecked", { shipmentPaymentId: payment.id, error });
  }
}

const CARD_HOLDER_MESSAGE =
  "Complete seu nome e CPF de cobrança em Configurações para pagar com cartão.";
const CARD_NOT_OPEN_MESSAGE =
  "Este pagamento mudou desde que você abriu. Feche e clique em Pagar com cartão de novo.";
const CARD_REFUSED_MESSAGE = "O banco recusou o cartão. Confira os dados ou use outro cartão.";
const CARD_UNCONFIRMED_MESSAGE =
  "Não conseguimos confirmar o pagamento agora. Espere alguns minutos e confira este pedido antes de tentar de novo, para não pagar duas vezes.";

/** The account's CNPJ when it sells as a company, else the person's CPF. */
function accountDocumentOf(holder: BillingHolder): string {
  return holder.company === null ? holder.cpf : holder.company.cnpj;
}

/**
 * Who holds the card for the risk check, with the CPF or CNPJ and contact confirmed on the card
 * form. A card of someone other than the account goes with the name printed on it.
 *
 * @throws When the billing name, CPF or e-mail is missing.
 */
export async function cardHolderOf(
  tenantId: string,
  contact: CardHolderContact & { readonly holderName: string },
): Promise<AsaasCardHolder> {
  const [holder, email] = await Promise.all([
    findBillingHolder(database, tenantId),
    findBillingOwnerEmail(database, tenantId),
  ]);
  if (holder === null || email === null) {
    throw validationError(CARD_HOLDER_MESSAGE);
  }
  const company = holder.company;
  const accountName = company === null ? holder.fullName : company.companyName;
  const isAccountCard = contact.holderDocument === accountDocumentOf(holder);
  return {
    name: isAccountCard ? accountName : contact.holderName,
    email,
    cpfCnpj: contact.holderDocument,
    postalCode: contact.cep,
    addressNumber: contact.addressNumber,
    phone: contact.phone,
  };
}

/** What fills the card form's owner fields: the account's billing data, empty when missing. */
export async function cardHolderDefaults(tenantId: string): Promise<CardHolderContact> {
  const holder = await findBillingHolder(database, tenantId);
  return {
    holderDocument: holder === null ? "" : accountDocumentOf(holder),
    phone: holder?.phone ?? "",
    cep: holder?.address?.cep ?? "",
    addressNumber: holder?.address?.number ?? "",
  };
}

/** What the reseller reads when the card was not charged; null when it was (or is in review). */
export function cardRefusalMessage(outcome: CardPaymentOutcome): string | null {
  if (outcome.kind === "refused") return CARD_REFUSED_MESSAGE;
  if (outcome.kind === "unconfirmed") return CARD_UNCONFIRMED_MESSAGE;
  if (outcome.kind === "not_open") return CARD_NOT_OPEN_MESSAGE;
  return null;
}

/**
 * Charges the card typed on SellBridge's form on the parcel's open card charge. The card is never
 * stored or logged.
 *
 * @throws When the charge is not open locally or Asaas cannot be reached.
 */
export async function payAsaasParcelByCard(input: {
  account: SupplierPaymentAccount;
  payment: ShipmentPayment;
  card: CardFormValues;
  holder: AsaasCardHolder;
}): Promise<CardPaymentOutcome> {
  const context = asaasContext();
  const chargeId = input.payment.preferenceId;
  if (context === null || chargeId === null) {
    throw validationError(UNCHECKED_MESSAGE);
  }
  try {
    return await payAsaasChargeByCard(context, {
      account: input.account,
      chargeId,
      card: {
        holderName: input.card.holderName,
        number: input.card.number,
        expiryMonth: input.card.expiry.month,
        expiryYear: input.card.expiry.year,
        securityCode: input.card.securityCode,
      },
      holder: input.holder,
    });
  } catch (error) {
    throw cardFriendly(error);
  }
}
