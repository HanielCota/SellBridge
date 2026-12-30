import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import {
  claimEscrowRelease,
  claimPaymentRefund,
  claimReturnRefund,
  markEscrowReleased,
  markPaymentRefundRefused,
  markReturnRefunded,
  markReturnRefundRefused,
  type HeldPayment,
  type HeldReturnCredit,
  type ShipmentPayment,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import {
  ESCROW_ATTENTION_BEFORE_DEADLINE_IN_DAYS,
  escrowActionFor,
  escrowNeedsAttention,
  returnRefundShares,
  type EscrowAction,
  type ReturnRefundShares,
  type EscrowHoldState,
} from "@sellbridge/shared/escrow-release";
import { logger } from "@sellbridge/shared/logger";
import { formatCents } from "@sellbridge/shared/money";
import type { ShipmentPaymentRefundReason } from "@sellbridge/shared/shipment-payments";
import { platformClient, withAsaasAccount } from "./account-access.ts";
import { platformSplitId, refundedCents, refundStanding } from "./charge-state.ts";
import type { AsaasContext } from "./context.ts";
import { isAsaasError } from "./http.ts";
import type { AsaasPayment } from "./schemas.ts";

/**
 * A release or refund that may not have reached Asaas (timeout, server error) is asked again only
 * after this long, once Asaas still shows the money held: never twice in a row.
 */
export const RETRY_UNCONFIRMED_AFTER_IN_MS = 60 * 60 * 1000;

/**
 * A refund Asaas keeps until someone authorizes it in its panel goes to the team only after this
 * long: whoever asked for it may be approving it already.
 */
export const REFUND_AUTHORIZATION_GRACE_IN_MS = 60 * 60 * 1000;

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const DEADLINE_CLOSE_WHY =
  "o prazo de segurança do Asaas está acabando e a entrega não foi confirmada.";

const REVIEW_DEADLINE_CLOSE_WHY =
  "o prazo de segurança do Asaas está acabando e o canal de venda ainda analisa a devolução do comprador.";

export type HeldMoneyOutcome =
  | { kind: "released" }
  | { kind: "refund_requested"; reason: ShipmentPaymentRefundReason }
  | { kind: "refund_refused" }
  | { kind: "return_refunded" }
  | { kind: "kept"; action: EscrowAction["kind"] };

function holdState(held: HeldPayment, now: Date): EscrowHoldState {
  const { payment } = held;
  return {
    shipmentStatus: held.shipmentStatus,
    deliveredAt: held.deliveredAt,
    hasOpenReturnClaim: held.hasOpenReturnClaim,
    returnCredit:
      held.returnCredit === null
        ? null
        : {
            owedCents: held.returnCredit.owedCents,
            refundRefused: held.returnCredit.refundRefusedAt !== null,
          },
    // Once the refund was asked, a sale seen leaving afterwards no longer stops it.
    cancelledMaybePosted: held.cancelledMaybePosted && payment.refundRequestedAt === null,
    cancelledAfterDelivery: held.cancelledAfterDelivery,
    returnReview: held.returnReview,
    hasChargeback: payment.status === "charged_back",
    teamDecision: payment.teamDecision,
    escrow:
      payment.escrowStatus === null || payment.escrowExpiresAt === null
        ? null
        : { status: payment.escrowStatus, expiresAt: payment.escrowExpiresAt },
    now,
  };
}

/** Logged for the team's Problemas page, with buttons to release or refund the money by hand. */
function reportNeedsDecision(held: HeldPayment, why: string): void {
  logger.error("asaas.held_payment_needs_decision", {
    reason: `Pagamento protegido de ${formatCents(held.payment.amountCents + held.payment.payerFeeCents)} precisa de uma decisão: ${why}`,
    problemKey: held.payment.id,
    shipmentPaymentId: held.payment.id,
    shipmentId: held.payment.shipmentId,
    supplierId: held.payment.supplierId,
    tenantId: held.tenantId,
    orderId: held.orderId,
  });
}

async function release(
  context: AsaasContext,
  input: { account: SupplierPaymentAccount; payment: ShipmentPayment; now: Date },
): Promise<HeldMoneyOutcome> {
  const { payment } = input;
  if (payment.directToSupplier) {
    // The split already paid the supplier: nothing to free at Asaas, only stop watching it.
    await markEscrowReleased(context.database, { paymentId: payment.id, now: input.now });
    logger.info("asaas.direct_payment_settled", { shipmentPaymentId: payment.id });
    return { kind: "released" };
  }
  const claimed = await claimEscrowRelease(context.database, {
    paymentId: payment.id,
    now: input.now,
    retryAfterInMs: RETRY_UNCONFIRMED_AFTER_IN_MS,
  });
  if (!claimed || payment.escrowId === null) {
    return { kind: "kept", action: "release" };
  }
  const escrowId = payment.escrowId;
  try {
    await platformClient(context).releaseEscrow(escrowId);
  } catch (error) {
    // Unknown or refused: the next round reads the guarantee back before anything else.
    logger.warn("asaas.release_unconfirmed", { shipmentPaymentId: payment.id, error });
    return { kind: "kept", action: "release" };
  }
  await markEscrowReleased(context.database, { paymentId: payment.id, now: input.now });
  logger.info("asaas.escrow_released", { shipmentPaymentId: payment.id });
  return { kind: "released" };
}

interface WholeRefund {
  account: SupplierPaymentAccount;
  held: HeldPayment;
  reason: ShipmentPaymentRefundReason;
  now: Date;
}

/** Why SellBridge must not ask for the refund itself, by what Asaas lists on the charge. */
function refundBlockOf(charge: AsaasPayment, payment: ShipmentPayment): RefundBlock | null {
  const standing = refundStanding(charge);
  if (standing === "part") {
    return "partly_refunded";
  }
  // A refund denied before SellBridge ever asked says nothing about this one.
  return standing === "denied" && payment.refundAskedAt !== null ? "refund_denied" : null;
}

/**
 * Gives the reseller the whole charge back. Asaas has no idempotency key, so three things keep it
 * from being asked twice: the charge is read right before (a refund done by hand or whose answer
 * was lost is already listed), the request is claimed in the database, and only this asks for it.
 */
async function refund(context: AsaasContext, input: WholeRefund): Promise<HeldMoneyOutcome> {
  const { payment } = input.held;
  const chargeId = payment.providerPaymentId;
  if (chargeId === null) {
    return { kind: "kept", action: "refund" };
  }
  const charge = await withAsaasAccount(context, input.account, async (client) =>
    client.getCharge(chargeId),
  );
  if (refundStanding(charge) === "whole") {
    return { kind: "kept", action: "refund" };
  }
  const block = refundBlockOf(charge, payment);
  if (block !== null) {
    await refundRefused(context, input, block);
    return { kind: "refund_refused" };
  }
  const claimed = await claimPaymentRefund(context.database, {
    paymentId: payment.id,
    reason: input.reason,
    now: input.now,
    retryAfterInMs: RETRY_UNCONFIRMED_AFTER_IN_MS,
  });
  return claimed ? askRefund(context, input, chargeId) : { kind: "kept", action: "refund" };
}

/** Sends the claimed refund; an unknown answer is read back by a later round before asking again. */
async function askRefund(
  context: AsaasContext,
  input: WholeRefund,
  chargeId: string,
): Promise<HeldMoneyOutcome> {
  const { payment } = input.held;
  try {
    await withAsaasAccount(context, input.account, async (client) =>
      client.refundCharge(chargeId, "Pagamento devolvido pelo SellBridge"),
    );
  } catch (error) {
    if (isAsaasError(error) && !error.outcomeUnknown && !error.rateLimited) {
      await refundRefused(context, input, error.issues.join(" ") || `http_${error.status}`);
      return { kind: "refund_refused" };
    }
    logger.warn("asaas.refund_unconfirmed", { shipmentPaymentId: payment.id, error });
    return { kind: "kept", action: "refund" };
  }
  logger.info("asaas.refund_requested", { shipmentPaymentId: payment.id, reason: input.reason });
  return { kind: "refund_requested", reason: input.reason };
}

const RETURN_REFUND_DESCRIPTION = "Devolução do produto pelo SellBridge";

/** What the team reads when the debt of a return must be given back by hand. */
function returnRefundRefusedText(owedCents: number): string {
  return `o Asaas não devolveu sozinho os ${formatCents(owedCents)} que o fornecedor deve ao revendedor pela devolução. Devolva esse valor ao revendedor pelo Asaas e depois libere o resto ao fornecedor.`;
}

async function returnRefundRefused(
  context: AsaasContext,
  input: { held: HeldPayment; credit: HeldReturnCredit; why: string; now: Date },
): Promise<HeldMoneyOutcome> {
  const first = await markReturnRefundRefused(context.database, {
    claimId: input.credit.claimId,
    now: input.now,
  });
  if (first) {
    logger.warn("asaas.return_refund_refused", {
      shipmentPaymentId: input.held.payment.id,
      claimId: input.credit.claimId,
      refusal: input.why,
    });
    reportNeedsDecision(input.held, returnRefundRefusedText(input.credit.owedCents));
  }
  return { kind: "refund_refused" };
}

/** The debt is paid; what the payment could not cover goes to the team. */
async function returnRefundTaken(
  context: AsaasContext,
  input: {
    held: HeldPayment;
    credit: HeldReturnCredit;
    refundCents: number;
    uncoveredCents: number;
    now: Date;
  },
): Promise<HeldMoneyOutcome> {
  await markReturnRefunded(context.database, { claimId: input.credit.claimId, now: input.now });
  logger.info("asaas.return_refunded", {
    shipmentPaymentId: input.held.payment.id,
    claimId: input.credit.claimId,
    refundCents: input.refundCents,
  });
  if (input.uncoveredCents > 0) {
    logger.error("asaas.return_refund_uncovered", {
      reason: `Devolução: ${formatCents(input.refundCents)} voltaram ao revendedor do pagamento guardado, mas o fornecedor ainda deve ${formatCents(input.uncoveredCents)}. Acerte esse valor com o fornecedor.`,
      problemKey: input.credit.claimId,
      shipmentPaymentId: input.held.payment.id,
      shipmentId: input.held.payment.shipmentId,
      supplierId: input.held.payment.supplierId,
      tenantId: input.held.tenantId,
      orderId: input.held.orderId,
    });
  }
  return { kind: "return_refunded" };
}

/**
 * Gives the reseller back what the supplier owes for a return, out of the parcel's held money,
 * with SellBridge's fee going back in proportion (Guilherme, 06/12/2026). Asaas has no
 * idempotency key: the charge is read first, so a refund whose answer was lost is never asked twice.
 */
async function returnRefund(
  context: AsaasContext,
  input: {
    account: SupplierPaymentAccount;
    held: HeldPayment;
    credit: HeldReturnCredit;
    now: Date;
  },
): Promise<HeldMoneyOutcome> {
  const { payment } = input.held;
  const chargeId = payment.providerPaymentId;
  if (chargeId === null) {
    return { kind: "kept", action: "return_refund" };
  }
  const shares = returnRefundShares({
    amountCents: payment.amountCents,
    platformFeeCents: payment.platformFeeCents,
    owedCents: input.credit.owedCents,
  });
  const taken = {
    ...input,
    refundCents: shares.refundCents,
    uncoveredCents: shares.uncoveredCents,
  };
  const charge = await withAsaasAccount(context, input.account, async (client) =>
    client.getCharge(chargeId),
  );
  if (input.credit.refundRequestedAt !== null && refundedCents(charge) >= shares.refundCents) {
    return returnRefundTaken(context, taken);
  }
  const splitId = platformSplitId(charge, context.settings.walletId);
  if (shares.platformShareCents > 0 && splitId === null) {
    // Without SellBridge's share named, Asaas would take the whole refund from the supplier.
    return returnRefundRefused(context, { ...input, why: "platform_split_missing" });
  }
  const claimed = await claimReturnRefund(context.database, {
    claimId: input.credit.claimId,
    refundCents: shares.refundCents,
    now: input.now,
    retryAfterInMs: RETRY_UNCONFIRMED_AFTER_IN_MS,
  });
  if (!claimed) {
    return { kind: "kept", action: "return_refund" };
  }
  const platformSplit =
    splitId === null ? null : { id: splitId, valueCents: shares.platformShareCents };
  const asked = await askReturnRefund(context, { ...input, chargeId, shares, platformSplit });
  return asked ?? returnRefundTaken(context, taken);
}

/** Sends the partial refund; null once Asaas took it, otherwise what this round ends with. */
async function askReturnRefund(
  context: AsaasContext,
  input: {
    account: SupplierPaymentAccount;
    held: HeldPayment;
    credit: HeldReturnCredit;
    now: Date;
    chargeId: string;
    shares: ReturnRefundShares;
    platformSplit: { id: string; valueCents: number } | null;
  },
): Promise<HeldMoneyOutcome | null> {
  try {
    await withAsaasAccount(context, input.account, async (client) =>
      client.refundChargePart(input.chargeId, {
        valueCents: input.shares.refundCents,
        description: RETURN_REFUND_DESCRIPTION,
        platformSplit: input.platformSplit,
      }),
    );
    return null;
  } catch (error) {
    if (isAsaasError(error) && !error.outcomeUnknown && !error.rateLimited) {
      const why = error.issues.join(" ") || `http_${error.status}`;
      return returnRefundRefused(context, { ...input, why });
    }
    logger.warn("asaas.return_refund_unconfirmed", {
      shipmentPaymentId: input.held.payment.id,
      error,
    });
    return { kind: "kept", action: "return_refund" };
  }
}

const DEADLINE_DAY = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: BRAZIL_TIME_ZONE,
});
const PAID_BY: Readonly<Record<string, string>> = { PIX: " por Pix", CREDIT_CARD: " no cartão" };

/**
 * The last moment the money can still be given back by hand: just before Asaas releases it at the
 * start (Brasília) of the guarantee's expiration day, so a day label shows the last whole day (a
 * guarantee ending on 20/12 leaves until 19/12). Null while Asaas reported no guarantee: a card is
 * held only once Asaas counts it as received, which can be weeks after the payment.
 */
export function manualRefundLastMoment(payment: ShipmentPayment): Date | null {
  if (payment.escrowExpiresAt === null) {
    return null;
  }
  return new Date(payment.escrowExpiresAt.getTime() - 1);
}

/** Why SellBridge stopped by itself, kept as the refund's error: Asaas refused nothing. */
export type RefundBlock = "partly_refunded" | "refund_denied";

function manualRefundLead(payment: ShipmentPayment, why: string): string {
  const paidBy = PAID_BY[payment.paymentMethod ?? ""] ?? "";
  const paid = `${formatCents(payment.amountCents + payment.payerFeeCents)} pagos${paidBy}`;
  if (why === "partly_refunded") {
    return `Devolução manual: uma parte dos ${paid} já foi devolvida no Asaas, então o SellBridge não pediu o resto. Confira quanto falta.`;
  }
  if (why === "refund_denied") {
    return `Devolução manual: a devolução dos ${paid} foi negada ou cancelada dentro do Asaas.`;
  }
  return `Devolução manual: o Asaas não devolveu sozinho ${paid}.`;
}

/** What the team reads on Problemas: this refund is theirs to make by hand, and until when. */
function manualRefundReason(payment: ShipmentPayment, why: string): string {
  const lead = manualRefundLead(payment, why);
  if (payment.directToSupplier) {
    return `${lead} A cobrança é da conta própria do fornecedor no Asaas e o valor não ficou guardado: combine com ele a devolução ao revendedor.`;
  }
  const lastMoment = manualRefundLastMoment(payment);
  if (lastMoment === null) {
    return `${lead} Alguém da equipe devolve ao revendedor pelo Asaas; o Asaas ainda não informou até quando guarda o valor.`;
  }
  return `${lead} Alguém da equipe devolve ao revendedor pelo Asaas até ${DEADLINE_DAY.format(lastMoment)}; depois disso o valor vai para o fornecedor.`;
}

async function refundRefused(
  context: AsaasContext,
  input: WholeRefund,
  why: string,
): Promise<void> {
  const { held } = input;
  const first = await markPaymentRefundRefused(context.database, {
    paymentId: held.payment.id,
    reason: input.reason,
    error: why,
    now: input.now,
  });
  if (first) {
    logger.error("asaas.refund_refused", {
      reason: manualRefundReason(held.payment, why),
      problemKey: held.payment.id,
      refusal: why,
      shipmentPaymentId: held.payment.id,
      shipmentId: held.payment.shipmentId,
      supplierId: held.payment.supplierId,
      tenantId: held.tenantId,
      orderId: held.orderId,
    });
  }
}

/**
 * For a held payment whose supplier account SellBridge cannot use (key refused, protection
 * missing): nothing can be released or refunded through it, so a parcel that needs a refund, a
 * decision or is close to Asaas's deadline goes to the team instead of waiting in silence.
 */
export function reportHeldWithoutAccount(held: HeldPayment, now: Date): void {
  const state = holdState(held, now);
  const action = escrowActionFor(state);
  const needsSomeone =
    action.kind === "refund" ||
    action.kind === "return_refund" ||
    (action.kind === "paused" && action.reason !== "return_review") ||
    escrowNeedsAttention(state);
  if (!needsSomeone) {
    return;
  }
  reportNeedsDecision(
    held,
    "a conta Asaas do fornecedor está fora do ar no SellBridge, então nada pode ser devolvido nem liberado por aqui. Peça ao fornecedor para ligar a conta de novo ou resolva direto no Asaas.",
  );
}

/** The guarantee is still on and Asaas releases the money on its own within a few days. */
function guaranteeEndsSoon(payment: ShipmentPayment, now: Date): boolean {
  if (payment.escrowStatus !== "active" || payment.escrowExpiresAt === null) {
    return false;
  }
  const attentionFrom =
    payment.escrowExpiresAt.getTime() - ESCROW_ATTENTION_BEFORE_DEADLINE_IN_DAYS * DAY_IN_MS;
  return now.getTime() >= attentionFrom;
}

/** What the team reads on Problemas: only the account's owner can let the refund go in Asaas. */
function awaitingAuthorizationReason(payment: ShipmentPayment, amountCents: number): string {
  const waiting = `A devolução de ${formatCents(amountCents)} está esperando autorização no painel do Asaas.`;
  if (payment.directToSupplier) {
    return `${waiting} A conta é do fornecedor: só ele pode aprovar. Peça para ele entrar no Asaas e aprovar.`;
  }
  const lead = `${waiting} Alguém da equipe precisa aprovar lá.`;
  const lastMoment = manualRefundLastMoment(payment);
  if (payment.escrowStatus !== "active" || lastMoment === null) {
    return lead;
  }
  return `${lead} Aprove até ${DEADLINE_DAY.format(lastMoment)}; depois disso o valor vai para o fornecedor.`;
}

/**
 * For a held payment whose refund Asaas keeps until someone authorizes it in its panel (an account
 * with critical-action authorization on): nothing more can be done from SellBridge, so the team is
 * told on Problemas once the grace period is over, or at once when Asaas's deadline is close or
 * nobody in SellBridge asked for the refund. A deadline warning the rule would give still goes too.
 *
 * @param amountCents - The money of the refunds waiting for authorization, in cents.
 */
export function reportRefundAwaitingAuthorization(
  held: HeldPayment,
  input: { amountCents: number; now: Date },
): void {
  const { payment } = held;
  const askedAt = payment.refundRequestedAt;
  const graceOver =
    askedAt === null || input.now.getTime() - askedAt.getTime() >= REFUND_AUTHORIZATION_GRACE_IN_MS;
  if (graceOver || guaranteeEndsSoon(payment, input.now)) {
    logger.error("asaas.held_payment_refund_awaiting_authorization", {
      reason: awaitingAuthorizationReason(payment, input.amountCents),
      problemKey: payment.id,
      shipmentPaymentId: payment.id,
      shipmentId: payment.shipmentId,
      supplierId: payment.supplierId,
      tenantId: held.tenantId,
      orderId: held.orderId,
    });
  }
  const state = holdState(held, input.now);
  if (escrowActionFor(state).kind !== "paused" && escrowNeedsAttention(state)) {
    reportNeedsDecision(held, DEADLINE_CLOSE_WHY);
  }
}

/**
 * A payment split straight to the supplier's own account never gets a guarantee: where the rule
 * would wait for one, it is done instead. Until then a cancelled or returned parcel is still
 * refunded, which takes the supplier's share back through the split. A return's debt has no held
 * money to come from, so the team settles it with the supplier.
 */
function directPaymentAction(action: EscrowAction, held: HeldPayment): EscrowAction {
  if (
    !held.payment.directToSupplier ||
    action.kind !== "wait" ||
    action.reason !== "escrow_not_started"
  ) {
    return action;
  }
  if (held.returnCredit !== null) {
    return { kind: "paused", reason: "return_claim" };
  }
  return { kind: "release" };
}

function returnClaimText(held: HeldPayment): string {
  if (held.returnCredit === null) {
    return "o revendedor abriu uma devolução.";
  }
  return `a devolução terminou com o fornecedor devendo ${formatCents(held.returnCredit.owedCents)} ao revendedor, e o pagamento foi direto para a conta do fornecedor. Acerte a devolução com ele.`;
}

/**
 * Applies the release rule to one held payment: frees the money to the supplier seven days after
 * the confirmed delivery, gives it back to the reseller when the parcel was cancelled, returned or
 * never delivered, and reports to the team what no rule decides or what is close to Asaas's
 * own deadline.
 */
export async function settleHeldPayment(
  context: AsaasContext,
  input: { account: SupplierPaymentAccount; held: HeldPayment; now: Date },
): Promise<HeldMoneyOutcome> {
  const state = holdState(input.held, input.now);
  const action = directPaymentAction(escrowActionFor(state), input.held);
  if (action.kind === "release") {
    return release(context, {
      account: input.account,
      payment: input.held.payment,
      now: input.now,
    });
  }
  if (action.kind === "refund") {
    const reason = action.reason === "team" ? "team" : action.reason;
    return refund(context, { ...input, reason });
  }
  if (action.kind === "return_refund" && input.held.returnCredit !== null) {
    return returnRefund(context, { ...input, credit: input.held.returnCredit });
  }
  if (action.kind === "paused" && action.reason === "chargeback") {
    reportNeedsDecision(
      input.held,
      "o comprador contestou o pagamento no cartão. Acompanhe a disputa no Asaas.",
    );
  }
  if (action.kind === "paused" && action.reason === "return_claim") {
    reportNeedsDecision(input.held, returnClaimText(input.held));
  }
  if (action.kind === "paused" && action.reason === "return_refund_refused") {
    const owedCents = input.held.returnCredit?.owedCents ?? 0;
    reportNeedsDecision(input.held, returnRefundRefusedText(owedCents));
  }
  if (action.kind === "paused" && action.reason === "cancelled_after_accept") {
    reportNeedsDecision(
      input.held,
      "o envio foi cancelado quando o fornecedor já podia ter postado. Confira com ele se postou.",
    );
  }
  if (action.kind === "paused" && action.reason === "cancelled_after_delivery") {
    reportNeedsDecision(
      input.held,
      "a venda foi cancelada depois da entrega. Confira se o produto voltou para o fornecedor.",
    );
  }
  if (
    action.kind === "paused" &&
    action.reason === "return_review" &&
    escrowNeedsAttention(state)
  ) {
    reportNeedsDecision(input.held, REVIEW_DEADLINE_CLOSE_WHY);
  }
  if (action.kind !== "paused" && escrowNeedsAttention(state)) {
    reportNeedsDecision(input.held, DEADLINE_CLOSE_WHY);
  }
  return { kind: "kept", action: action.kind };
}
