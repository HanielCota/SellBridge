import {
  applyProviderPayment,
  findShipmentPaymentById,
  listShipmentPaymentCheckouts,
  markEscrowReleased,
  saveShipmentPaymentEscrow,
  saveShipmentPaymentProviderFee,
  type ShipmentPayment,
  type ShipmentPaymentCheckout,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { formatCents } from "@sellbridge/shared/money";
import { endOfBrazilDay } from "@sellbridge/shared/period-range";
import { z } from "zod";
import { withAsaasAccount } from "./account-access.ts";
import {
  asaasChargeState,
  asaasFeeCents,
  chargesWithMoneyTaken,
  directChargeRefusal,
  platformShareCents,
  unpaidCharges,
  type AsaasChargeState,
} from "./charge-state.ts";
import type { AsaasAccountClient } from "./client.ts";
import type { AsaasContext } from "./context.ts";
import { AsaasError, isAsaasError } from "./http.ts";
import { centsFromAsaasValue } from "./money.ts";
import type { AsaasPayment } from "./schemas.ts";

export type AsaasSyncResult =
  | { kind: "applied"; payment: ShipmentPayment; charge: AsaasChargeState }
  | { kind: "ignored"; reason: string };

const externalReferenceSchema = z.uuid();

/**
 * Asaas sends only the day the money came in (YYYY-MM-DD, São Paulo), never the time. The supplier's
 * accept and dispatch times count from the payment, so it is recorded at the latest moment it can
 * have happened: now for a payment of today, the end of the day for one SellBridge sees later.
 * Either way the supplier's times never start before the reseller really paid.
 */
function approvedAtOf(paidOn: string | null, chargeId: string, now: Date): Date {
  if (paidOn === null) {
    return now;
  }
  const afterPaidDay = endOfBrazilDay(paidOn.slice(0, 10));
  if (afterPaidDay === null) {
    throw new AsaasError(`Asaas sent an invalid payment date "${paidOn}" on charge ${chargeId}`, {
      status: null,
    });
  }
  const lastMomentOfPaidDay = afterPaidDay.getTime() - 1;
  return new Date(Math.min(now.getTime(), lastMomentOfPaidDay));
}

/**
 * The checkout the charge settles the parcel through, or why it does not: it must be one
 * SellBridge opened for this parcel, for that amount (products plus the payer's fee), with
 * SellBridge's fee in its split; in a supplier's own account it must also have been paid through
 * Asaas with that share still standing.
 */
async function chargeCheckout(
  context: AsaasContext,
  local: ShipmentPayment,
  charge: AsaasPayment,
): Promise<{ checkout: ShipmentPaymentCheckout } | { refusal: string }> {
  const checkouts = await listShipmentPaymentCheckouts(context.database, local.id);
  const checkout = checkouts.find((candidate) => candidate.preferenceId === charge.id);
  if (checkout === undefined) {
    return { refusal: "outside_checkout" };
  }
  if (centsFromAsaasValue(charge.value) !== checkout.amountCents + checkout.payerFeeCents) {
    return { refusal: "amount_mismatch" };
  }
  if (platformShareCents(charge, context.settings.walletId) !== checkout.platformFeeCents) {
    return { refusal: "fee_mismatch" };
  }
  const direct = local.directToSupplier
    ? directChargeRefusal(charge, context.settings.walletId)
    : null;
  return direct === null ? { checkout } : { refusal: direct };
}

async function parcelOf(
  context: AsaasContext,
  account: SupplierPaymentAccount,
  charge: AsaasPayment,
): Promise<{ local: ShipmentPayment } | { reason: string }> {
  const reference = externalReferenceSchema.safeParse(charge.externalReference);
  if (!reference.success) {
    return { reason: "foreign_reference" };
  }
  const local = await findShipmentPaymentById(context.database, reference.data);
  if (local?.provider !== "asaas" || local.supplierId !== account.supplierId) {
    return { reason: "unknown_payment" };
  }
  return { local };
}

/**
 * The guarantee ended while SellBridge neither released nor refunded the money and before its
 * deadline: nothing SellBridge decided freed it, so the team has to look.
 */
function endedWithoutSellBridge(payment: ShipmentPayment, expiresAt: Date, now: Date): boolean {
  return (
    payment.releasedAt === null &&
    payment.releaseRequestedAt === null &&
    payment.refundRequestedAt === null &&
    now.getTime() < expiresAt.getTime()
  );
}

function logEndedWithoutSellBridge(payment: ShipmentPayment, escrowId: string): void {
  logger.error("asaas.escrow_ended_unexpectedly", {
    reason: `O dinheiro protegido de ${formatCents(payment.amountCents + payment.payerFeeCents)} saiu da proteção no Asaas antes do prazo, sem o SellBridge liberar nem devolver. Confira a cobrança no Asaas.`,
    problemKey: escrowId,
    shipmentPaymentId: payment.id,
    shipmentId: payment.shipmentId,
    supplierId: payment.supplierId,
  });
}

/**
 * Keeps the fee Asaas took from a paid parcel for the supplier's statement. Payments still held
 * when this started being recorded get theirs on the next reading.
 */
async function saveProviderFee(
  context: AsaasContext,
  payment: ShipmentPayment,
  charge: AsaasPayment,
): Promise<void> {
  if (payment.paidAt === null || payment.providerFeeCents !== null) {
    return;
  }
  const feeCents = asaasFeeCents(charge);
  if (feeCents === null) {
    return;
  }
  await saveShipmentPaymentProviderFee(context.database, { paymentId: payment.id, feeCents });
}

/** Keeps the guarantee as Asaas reports it; one ended without SellBridge counts as released. */
async function saveEscrow(
  context: AsaasContext,
  payment: ShipmentPayment,
  state: AsaasChargeState,
): Promise<void> {
  if (state.escrow === null || state.escrowId === null) {
    return;
  }
  await saveShipmentPaymentEscrow(context.database, {
    paymentId: payment.id,
    escrowId: state.escrowId,
    escrowStatus: state.escrow.status,
    escrowExpiresAt: state.escrow.expiresAt,
  });
  if (
    state.escrow.status !== "done" ||
    state.status !== "approved" ||
    state.escrowEndedWithoutRelease ||
    state.refundInProgress
  ) {
    return;
  }
  const now = new Date();
  if (endedWithoutSellBridge(payment, state.escrow.expiresAt, now)) {
    logEndedWithoutSellBridge(payment, state.escrowId);
  }
  await markEscrowReleased(context.database, { paymentId: payment.id, now });
}

/** What the team reads for a paid charge SellBridge does not take as the parcel paid. */
function paidRefusalText(charge: AsaasPayment, refusal: string): string {
  const amount = formatCents(centsFromAsaasValue(charge.value));
  if (refusal === "settled_outside_asaas") {
    return `O fornecedor marcou no Asaas dele a cobrança de ${amount} como recebida fora do Asaas (em dinheiro ou por cobrança de dívida), sem passar pela divisão dos 4% do SellBridge. O pedido segue sem pagamento: confira com o fornecedor e o revendedor.`;
  }
  if (refusal === "fee_split_undone") {
    return `A cobrança de ${amount} foi paga no Asaas do fornecedor, mas a parte do SellBridge na divisão foi cancelada ou recusada. Confira no Asaas e acerte os 4% com o fornecedor.`;
  }
  return `Um pagamento de ${amount} entrou no Asaas do fornecedor fora da cobrança aberta pelo SellBridge. Confira no Asaas e devolva ao revendedor ou acerte com o fornecedor.`;
}

/** A refused charge that took the reseller's money goes to the team; an unpaid one only to the log. */
function logRefusal(payment: ShipmentPayment, charge: AsaasPayment, refusal: string): void {
  if (chargesWithMoneyTaken([charge]).length === 0) {
    logger.warn("asaas.payment_refused", { shipmentPaymentId: payment.id, reason: refusal });
    return;
  }
  logger.error("asaas.paid_charge_refused", {
    reason: paidRefusalText(charge, refusal),
    problemKey: charge.id,
    refusal,
    shipmentPaymentId: payment.id,
    shipmentId: payment.shipmentId,
    supplierId: payment.supplierId,
    chargeId: charge.id,
  });
}

/** What the team does about a parcel paid twice, by where the first payment stands. */
function duplicateReason(payment: ShipmentPayment, charge: AsaasPayment): string {
  const amount = formatCents(centsFromAsaasValue(charge.value));
  if (payment.status === "refunded") {
    return `O revendedor pagou de novo (${amount}) um envio que já tinha sido devolvido. Devolva este segundo pagamento a ele no Asaas.`;
  }
  if (payment.status === "charged_back") {
    return `O revendedor pagou de novo (${amount}) um envio cujo primeiro pagamento está contestado no cartão. Devolva este segundo pagamento a ele no Asaas.`;
  }
  return `Pagamento em dobro ao fornecedor (${amount}): devolva um dos pagamentos ao revendedor no Asaas.`;
}

function logDuplicate(payment: ShipmentPayment, charge: AsaasPayment): void {
  const duplicateChargeId = charge.id;
  // Two paid charges for one parcel: the reseller paid twice and one must go back by hand.
  logger.error("asaas.duplicate_payment", {
    reason: duplicateReason(payment, charge),
    problemKey: duplicateChargeId,
    shipmentPaymentId: payment.id,
    shipmentId: payment.shipmentId,
    supplierId: payment.supplierId,
    recordedPaymentId: payment.providerPaymentId,
    duplicatePaymentId: duplicateChargeId,
  });
}

/**
 * Records what Asaas says about one charge on the parcel it was opened for: its status, how it
 * was paid and the guarantee holding the money. A charge SellBridge did not open for the parcel,
 * for its amount and fee, is ignored; a second paid charge is reported as a duplicate.
 */
export async function applyAsaasCharge(
  context: AsaasContext,
  input: { account: SupplierPaymentAccount; charge: AsaasPayment },
): Promise<AsaasSyncResult> {
  const parcel = await parcelOf(context, input.account, input.charge);
  if ("reason" in parcel) {
    return { kind: "ignored", reason: parcel.reason };
  }
  const settled = await chargeCheckout(context, parcel.local, input.charge);
  if ("refusal" in settled) {
    logRefusal(parcel.local, input.charge, settled.refusal);
    return { kind: "ignored", reason: settled.refusal };
  }
  const { checkout } = settled;
  const state = asaasChargeState(input.charge);
  const paidOn = input.charge.confirmedDate ?? input.charge.paymentDate ?? null;
  const outcome = await applyProviderPayment(context.database, {
    paymentId: parcel.local.id,
    providerPaymentId: input.charge.id,
    status: state.status,
    paymentMethod: state.paymentMethod,
    approvedAt: approvedAtOf(paidOn, input.charge.id, new Date()),
    // The parcel keeps what this charge asked: the reseller may have switched method since.
    charged: {
      amountCents: checkout.amountCents,
      platformFeeCents: checkout.platformFeeCents,
      payerFeeCents: checkout.payerFeeCents,
    },
  });
  if (outcome === null) {
    return { kind: "ignored", reason: "unknown_payment" };
  }
  if (outcome.kind === "duplicate") {
    logDuplicate(outcome.payment, input.charge);
    return { kind: "ignored", reason: "duplicate" };
  }
  // Another charge of the parcel (a refunded second one, an old attempt) never speaks for the
  // guarantee or the fee of the charge the parcel holds.
  if (outcome.payment.providerPaymentId === input.charge.id) {
    await saveEscrow(context, outcome.payment, state);
    await saveProviderFee(context, outcome.payment, input.charge);
  }
  const saved = await findShipmentPaymentById(context.database, outcome.payment.id);
  return { kind: "applied", payment: saved ?? outcome.payment, charge: state };
}

/** Reads one charge back from Asaas with the supplier's key and records it. */
export async function syncAsaasCharge(
  context: AsaasContext,
  input: { account: SupplierPaymentAccount; chargeId: string },
): Promise<AsaasSyncResult> {
  const charge = await withAsaasAccount(context, input.account, async (client) =>
    client.getCharge(input.chargeId),
  );
  return applyAsaasCharge(context, { account: input.account, charge });
}

/** Applies every charge for duplicate reporting and remembers whether the parcel accepted one. */
export async function syncAsaasParcelCharges(
  context: AsaasContext,
  account: SupplierPaymentAccount,
  charges: readonly AsaasPayment[],
): Promise<boolean> {
  let acceptedPayment = false;
  for (const charge of charges) {
    const result = await applyAsaasCharge(context, { account, charge });
    if (
      result.kind === "applied" &&
      result.charge.moneyTaken &&
      result.payment.paidAt !== null &&
      result.payment.providerPaymentId === charge.id
    ) {
      acceptedPayment = true;
    }
  }
  return acceptedPayment;
}

/** Removes the parcel's charges the reseller could still pay, all but `keepId` when given. */
export async function deleteUnpaidCharges(
  client: AsaasAccountClient,
  charges: readonly AsaasPayment[],
  keepId: string | null = null,
): Promise<void> {
  for (const charge of unpaidCharges(charges)) {
    if (charge.id === keepId) {
      continue;
    }
    try {
      const removed = await client.deleteCharge(charge.id);
      if (!removed) {
        throw new AsaasError("Asaas did not confirm charge removal", { status: null });
      }
    } catch (error) {
      // A webhook and the reconciler can both try to remove the same charge.
      if (isAsaasError(error) && error.status === 404) {
        logger.info("asaas.charge_already_removed", { chargeId: charge.id });
        continue;
      }
      throw error;
    }
  }
}

/**
 * After a notice that a charge took the money: the parcel's other open charges are removed, so
 * the reseller cannot pay the same parcel twice.
 */
export async function closeAsaasChargesBesidePaid(
  context: AsaasContext,
  input: { account: SupplierPaymentAccount; payment: ShipmentPayment },
): Promise<void> {
  const { paidAt, providerPaymentId } = input.payment;
  if (paidAt === null || providerPaymentId === null) {
    return;
  }
  await withAsaasAccount(context, input.account, async (client) => {
    const charges = await client.findCharges(input.payment.id);
    const paidCharge = chargesWithMoneyTaken(charges).some(
      (charge) => charge.id === providerPaymentId,
    );
    if (!paidCharge) {
      return;
    }
    await deleteUnpaidCharges(client, charges);
  });
}

/**
 * Reads back every charge carrying the parcel's reference, so a lost notice never leaves a
 * parcel looking unpaid, and a second paid charge always shows up on Problemas. A paid parcel
 * keeps no open charge beside the paid one.
 */
export async function reconcileAsaasParcel(
  context: AsaasContext,
  input: { account: SupplierPaymentAccount; payment: ShipmentPayment },
): Promise<void> {
  const charges = await withAsaasAccount(context, input.account, async (client) =>
    client.findCharges(input.payment.id),
  );
  // The recorded charge first, so any other paid one is the duplicate.
  const ordered = charges.toSorted(
    (first, second) =>
      Number(second.id === input.payment.providerPaymentId) -
      Number(first.id === input.payment.providerPaymentId),
  );
  const acceptedPayment = await syncAsaasParcelCharges(context, input.account, ordered);
  if (acceptedPayment && unpaidCharges(charges).length > 0) {
    await withAsaasAccount(context, input.account, async (client) =>
      deleteUnpaidCharges(client, charges),
    );
  }
}
