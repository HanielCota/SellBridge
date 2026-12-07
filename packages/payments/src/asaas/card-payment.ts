import type { SupplierPaymentAccount } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { withAsaasAccount } from "./account-access.ts";
import { asaasChargeState } from "./charge-state.ts";
import { applyAsaasCharge } from "./charge-sync.ts";
import type { AsaasCardHolder, AsaasCreditCard } from "./client.ts";
import type { AsaasContext } from "./context.ts";
import { AsaasError, isAsaasError } from "./http.ts";
import type { AsaasPayment } from "./schemas.ts";

export type CardPaymentOutcome =
  /** The card was charged: the money is held until the delivery. */
  | { kind: "paid" }
  /** Asaas's risk check is still looking at it; the notice settles it. */
  | { kind: "under_review" }
  /** The bank or Asaas refused the card; nothing was charged. */
  | { kind: "refused" }
  /** The answer never came and the charge still looks unpaid: the payer must not try again yet. */
  | { kind: "unconfirmed" }
  /** The charge is no longer an open card charge (removed, overdue, or opened for Pix): nothing sent. */
  | { kind: "not_open" };

function outcomeOf(charge: AsaasPayment): CardPaymentOutcome {
  const status = asaasChargeState(charge).status;
  if (status === "approved") {
    return { kind: "paid" };
  }
  if (status === "in_process") {
    return { kind: "under_review" };
  }
  return { kind: "unconfirmed" };
}

/**
 * A card charge no longer pending before anything is sent: an earlier attempt whose answer was
 * lost may have paid it, so a paid or reviewed charge is recorded and reported as such instead of
 * asking the payer to start over; anything else (overdue, refunded) is not open.
 */
async function settledOutcome(
  context: AsaasContext,
  account: SupplierPaymentAccount,
  charge: AsaasPayment,
): Promise<CardPaymentOutcome> {
  const status = asaasChargeState(charge).status;
  if (status !== "approved" && status !== "in_process") {
    return { kind: "not_open" };
  }
  await applyAsaasCharge(context, { account, charge });
  return outcomeOf(charge);
}

/**
 * Charges the card on the parcel's open card charge, in the supplier's account, and records the
 * answer. The charge is read first, so a paid, removed or Pix charge is never sent a card. The
 * card only passes through: it is never stored, logged or put in an error. A
 * request whose outcome is unknown is never repeated: the charge is read back instead.
 *
 * @throws {AsaasError} When Asaas cannot be reached even to read the charge back, or answers
 * something other than a refusal.
 * @throws {AsaasAccountUnavailableError} When the account's key is unusable.
 */
export async function payAsaasChargeByCard(
  context: AsaasContext,
  input: {
    account: SupplierPaymentAccount;
    chargeId: string;
    card: AsaasCreditCard;
    holder: AsaasCardHolder;
  },
): Promise<CardPaymentOutcome> {
  const { account, chargeId } = input;
  return withAsaasAccount(context, account, async (client) => {
    const open = await client.getCharge(chargeId);
    if (open.billingType !== "CREDIT_CARD" || open.deleted === true) {
      return { kind: "not_open" };
    }
    if (open.status !== "PENDING") {
      return settledOutcome(context, account, open);
    }
    try {
      const charge = await client.payWithCreditCard(chargeId, input.card, input.holder);
      await applyAsaasCharge(context, { account, charge });
      return outcomeOf(charge);
    } catch (error) {
      if (isAsaasError(error) && error.status === 400 && !error.rateLimited) {
        // Asaas's own codes say why; its descriptions may echo what was typed, so they stay out.
        logger.warn("asaas.card_refused", { chargeId, codes: error.codes });
        return { kind: "refused" };
      }
      if (isAsaasError(error) && !error.outcomeUnknown) {
        // Any other refusal goes on without Asaas's descriptions, which may echo the card.
        throw new AsaasError(`Asaas refused the card payment on charge ${chargeId}`, {
          status: error.status,
          codes: error.codes,
        });
      }
      if (!isAsaasError(error)) {
        throw error;
      }
      logger.warn("asaas.card_outcome_unknown", { chargeId, status: error.status });
      const charge = await client.getCharge(chargeId);
      await applyAsaasCharge(context, { account, charge });
      return outcomeOf(charge);
    }
  });
}
