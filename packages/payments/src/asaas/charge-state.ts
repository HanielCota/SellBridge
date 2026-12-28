import type { EscrowGuarantee } from "@sellbridge/shared/escrow-release";
import type { ShipmentPaymentStatus } from "@sellbridge/shared/shipment-payments";
import { centsFromAsaasValue } from "./money.ts";
import type { AsaasPayment } from "./schemas.ts";

/** Asaas charge statuses in which the payer's money was taken and not given back. */
const MONEY_TAKEN_STATUSES = new Set([
  "CONFIRMED",
  "RECEIVED",
  "RECEIVED_IN_CASH",
  "REFUND_REQUESTED",
  "REFUND_IN_PROGRESS",
  "CHARGEBACK_REQUESTED",
  "CHARGEBACK_DISPUTE",
  "AWAITING_CHARGEBACK_REVERSAL",
  "DUNNING_RECEIVED",
]);

const REFUNDING_STATUSES = new Set(["REFUND_REQUESTED", "REFUND_IN_PROGRESS"]);

/**
 * A refund an account with critical-action authorization on keeps until someone approves it in
 * the Asaas panel (every subaccount refund in the sandbox on 06/12/2026, full or partial).
 */
const REFUND_AWAITING_AUTHORIZATION = "AWAITING_CRITICAL_ACTION_AUTHORIZATION";

/** Why a guarantee ended that does not mean the supplier got the money. */
const ESCROW_ENDINGS_WITHOUT_RELEASE = new Set(["PAYMENT_REFUNDED", "CHARGEBACK"]);

const CHARGEBACK_STATUSES = new Set([
  "CHARGEBACK_REQUESTED",
  "CHARGEBACK_DISPUTE",
  "AWAITING_CHARGEBACK_REVERSAL",
]);

/**
 * How SellBridge keeps an Asaas status. A refund or dispute in progress still counts as paid, so
 * no second charge opens meanwhile; an unknown status stays pending, never paid.
 */
function shipmentPaymentStatus(payment: AsaasPayment): ShipmentPaymentStatus {
  if (payment.deleted === true) {
    return "cancelled";
  }
  if (payment.status === "REFUNDED") {
    return "refunded";
  }
  if (CHARGEBACK_STATUSES.has(payment.status)) {
    return "charged_back";
  }
  if (MONEY_TAKEN_STATUSES.has(payment.status)) {
    return "approved";
  }
  if (payment.status === "AWAITING_RISK_ANALYSIS") {
    return "in_process";
  }
  return "pending";
}

/** Brasília has had no daylight saving time since 2019. */
const BRASILIA_OFFSET = "-03:00";
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The guarantee's deadline. Asaas gives a calendar date (with or without a time); the start of
 * that day in Brasília is the earliest the money can leave on its own.
 *
 * @throws {RangeError} When the date is missing or not a date.
 */
function escrowExpiry(expirationDate: string | null | undefined): Date {
  const day = expirationDate?.slice(0, 10) ?? "";
  const expiresAt = new Date(`${day}T00:00:00${BRASILIA_OFFSET}`);
  if (CALENDAR_DAY.test(day) && Number.isFinite(expiresAt.getTime())) {
    return expiresAt;
  }
  throw new RangeError(`Asaas escrow expiration date is not a date: ${expirationDate}`);
}

/**
 * An unknown guarantee status counts as ended: SellBridge never acts twice on the money. A
 * guarantee Asaas lists before giving it a deadline is read as none yet; the next reading has it.
 */
function escrowGuarantee(escrow: NonNullable<AsaasPayment["escrow"]>): EscrowGuarantee | null {
  if (escrow.expirationDate === null || escrow.expirationDate === undefined) {
    return null;
  }
  return {
    status: escrow.status === "ACTIVE" ? "active" : "done",
    expiresAt: escrowExpiry(escrow.expirationDate),
  };
}

export interface AsaasChargeState {
  readonly paymentId: string;
  readonly status: ShipmentPaymentStatus;
  /** The payer's money was taken and not given back: a second such charge is a duplicate. */
  readonly moneyTaken: boolean;
  readonly hasChargeback: boolean;
  readonly amountCents: number;
  readonly escrowId: string | null;
  readonly escrow: EscrowGuarantee | null;
  /** Every refund Asaas lists is done (and there is at least one). */
  readonly refundDone: boolean;
  /** Asaas is already giving the money back: asking again would be refused. */
  readonly refundInProgress: boolean;
  /**
   * The money of the refunds Asaas keeps until someone authorizes them in its panel, in cents, or
   * null when none waits for that.
   */
  readonly refundAwaitingAuthorizationCents: number | null;
  /** The guarantee ended because the money went back to the buyer, not to the supplier. */
  readonly escrowEndedWithoutRelease: boolean;
  readonly paymentMethod: string | null;
}

/** A refund listed without its value counts as the whole charge: the team checks it in Asaas. */
function refundAwaitingAuthorizationCents(payment: AsaasPayment): number | null {
  const waiting = (payment.refunds ?? []).filter(
    (refund) => refund.status === REFUND_AWAITING_AUTHORIZATION,
  );
  if (waiting.length === 0) {
    return null;
  }
  let totalCents = 0;
  for (const refund of waiting) {
    if (refund.value === null || refund.value === undefined) {
      return centsFromAsaasValue(payment.value);
    }
    totalCents += centsFromAsaasValue(refund.value);
  }
  return totalCents;
}

/**
 * What a charge read back from Asaas means for SellBridge.
 *
 * @throws {RangeError} When the amount or the guarantee's deadline is not usable.
 */
export function asaasChargeState(payment: AsaasPayment): AsaasChargeState {
  const status = shipmentPaymentStatus(payment);
  const refunds = payment.refunds ?? [];
  return {
    paymentId: payment.id,
    status,
    moneyTaken: payment.deleted !== true && MONEY_TAKEN_STATUSES.has(payment.status),
    hasChargeback: CHARGEBACK_STATUSES.has(payment.status),
    amountCents: centsFromAsaasValue(payment.value),
    escrowId: payment.escrow?.id ?? null,
    escrow:
      payment.escrow === null || payment.escrow === undefined
        ? null
        : escrowGuarantee(payment.escrow),
    refundDone: refunds.length > 0 && refunds.every((refund) => refund.status === "DONE"),
    refundInProgress:
      REFUNDING_STATUSES.has(payment.status) ||
      refunds.some((refund) => refund.status !== "DONE" && refund.status !== "CANCELLED"),
    refundAwaitingAuthorizationCents: refundAwaitingAuthorizationCents(payment),
    escrowEndedWithoutRelease: ESCROW_ENDINGS_WITHOUT_RELEASE.has(
      payment.escrow?.finishReason ?? "",
    ),
    paymentMethod: payment.billingType ?? null,
  };
}

/** Statuses the account owner sets itself: the payer did not pay through Asaas. */
const SETTLED_OUTSIDE_ASAAS = new Set(["RECEIVED_IN_CASH", "DUNNING_RECEIVED"]);
/** A paid charge whose split must still pay SellBridge. */
const PAID_STATUSES = new Set(["CONFIRMED", "RECEIVED"]);
/** Split entries Asaas will not pay out. */
const SPLIT_UNDONE_STATUSES = new Set(["CANCELLED", "REFUSED"]);

/**
 * Why a charge in a supplier's own Asaas account does not count as the reseller paying through
 * SellBridge, or null when it does. The supplier controls that account: it can mark the charge as
 * received in cash (with no split paid) or have SellBridge's share cancelled, so only a payment
 * through Asaas with SellBridge's split still standing settles the parcel.
 */
export function directChargeRefusal(charge: AsaasPayment, walletId: string): string | null {
  if (SETTLED_OUTSIDE_ASAAS.has(charge.status)) {
    return "settled_outside_asaas";
  }
  const share = (charge.split ?? []).find((entry) => entry.walletId === walletId);
  if (PAID_STATUSES.has(charge.status) && SPLIT_UNDONE_STATUSES.has(share?.status ?? "")) {
    return "fee_split_undone";
  }
  return null;
}

/** The id of SellBridge's share in the charge's split, or null when it has none. */
export function platformSplitId(charge: AsaasPayment, walletId: string): string | null {
  const share = (charge.split ?? []).find((entry) => entry.walletId === walletId);
  return share?.id ?? null;
}

/**
 * What Asaas lists as given back from the charge, in cents, a refund still in progress included:
 * it was asked and must not be asked twice. Cancelled refunds do not count.
 */
export function refundedCents(charge: AsaasPayment): number {
  return (charge.refunds ?? [])
    .filter((refund) => refund.status !== "CANCELLED")
    .reduce((total, refund) => total + centsFromAsaasValue(refund.value ?? 0), 0);
}

/**
 * What Asaas already did about giving the whole charge back: nothing, all of it (done or on its
 * way), only a part, or a refund somebody denied. Only "none" may be asked without a second look.
 */
export type RefundStanding = "none" | "whole" | "part" | "denied";

/** A refund listed without its value counts as the whole charge: never asked again by mistake. */
export function refundStanding(charge: AsaasPayment): RefundStanding {
  if (charge.status === "REFUNDED" || REFUNDING_STATUSES.has(charge.status)) {
    return "whole";
  }
  const refunds = charge.refunds ?? [];
  const standing = refunds.filter((refund) => refund.status !== "CANCELLED");
  if (standing.length === 0) {
    return refunds.length === 0 ? "none" : "denied";
  }
  const isWhole =
    standing.some((refund) => refund.value === null || refund.value === undefined) ||
    refundedCents(charge) >= centsFromAsaasValue(charge.value);
  return isWhole ? "whole" : "part";
}

/** SellBridge's share in the charge's split, in cents (zero when it has none). */
export function platformShareCents(charge: AsaasPayment, walletId: string): number {
  const share = (charge.split ?? []).find((entry) => entry.walletId === walletId);
  return share?.fixedValue == null ? 0 : centsFromAsaasValue(share.fixedValue);
}

/**
 * What Asaas kept as its own fee from the charge, in cents, or null when it did not say or said
 * something impossible. `netValue` is the value after Asaas's fee only: SellBridge's split share
 * comes out of it afterwards (docs.asaas.com/docs/split-de-pagamentos, checked in the sandbox on
 * 23/11/2026: a R$ 80,00 boleto with a R$ 0,80 split had a netValue of R$ 79,01).
 */
export function asaasFeeCents(charge: AsaasPayment): number | null {
  if (charge.netValue == null) {
    return null;
  }
  const fee = centsFromAsaasValue(charge.value) - centsFromAsaasValue(charge.netValue);
  if (fee < 0 || fee > centsFromAsaasValue(charge.value)) {
    return null;
  }
  return fee;
}

/** The charge asks for exactly the parcel's amount, with SellBridge's fee in its split. */
export function chargeMatchesParcel(
  charge: AsaasPayment,
  parcel: { amountCents: number; platformFeeCents: number; payerFeeCents: number },
  walletId: string,
): boolean {
  return (
    centsFromAsaasValue(charge.value) === parcel.amountCents + parcel.payerFeeCents &&
    platformShareCents(charge, walletId) === parcel.platformFeeCents
  );
}

/**
 * The charges, among those carrying one parcel's reference, whose money was taken: more than one
 * means the reseller paid twice and the extra one has to be given back.
 */
export function chargesWithMoneyTaken(payments: readonly AsaasPayment[]): AsaasPayment[] {
  return payments.filter(
    (payment) => payment.deleted !== true && MONEY_TAKEN_STATUSES.has(payment.status),
  );
}

const UNPAID_STATUSES = new Set(["PENDING", "OVERDUE"]);

/** The charges, among those carrying one parcel's reference, the reseller could still pay. */
export function unpaidCharges(payments: readonly AsaasPayment[]): AsaasPayment[] {
  return payments.filter(
    (payment) => payment.deleted !== true && UNPAID_STATUSES.has(payment.status),
  );
}
