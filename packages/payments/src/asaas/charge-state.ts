import type { EscrowGuarantee } from "@sellbridge/shared/escrow-release";
import type { ShipmentPaymentStatus } from "@sellbridge/shared/shipment-payments";
import type { AsaasSplitShare } from "./client.ts";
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

/** An unknown guarantee status counts as ended: SellBridge never acts twice on the money. */
function escrowGuarantee(escrow: NonNullable<AsaasPayment["escrow"]>): EscrowGuarantee {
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
  /** The guarantee ended because the money went back to the buyer, not to the supplier. */
  readonly escrowEndedWithoutRelease: boolean;
  readonly paymentMethod: string | null;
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
    escrowEndedWithoutRelease: ESCROW_ENDINGS_WITHOUT_RELEASE.has(
      payment.escrow?.finishReason ?? "",
    ),
    paymentMethod: payment.billingType ?? null,
  };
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

/**
 * Who the split of a parcel's charge pays. A SellBridge subaccount issues the charge and sends
 * SellBridge's fee to SellBridge's wallet; for a supplier's own Asaas account SellBridge's account
 * issues it and sends the supplier's share to the supplier's wallet.
 */
export type ParcelSplit =
  | { readonly kind: "platform_fee"; readonly walletId: string }
  | { readonly kind: "supplier_share"; readonly walletId: string };

interface ParcelAmounts {
  readonly amountCents: number;
  readonly platformFeeCents: number;
}

/** Asaas takes percentages with up to 4 decimals. */
const PERCENT_SCALE = 10_000;

/**
 * The supplier's percentage of what is left after Asaas's fee: all but SellBridge's fee rate, so
 * both pay Asaas's fee in the same proportion. Rounded down to Asaas's 4 decimals.
 *
 * @throws {RangeError} When the amount is not positive or the fee is outside it.
 */
export function supplierSharePercent(parcel: ParcelAmounts): number {
  const { amountCents, platformFeeCents } = parcel;
  if (amountCents <= 0 || platformFeeCents < 0 || platformFeeCents > amountCents) {
    throw new RangeError(
      `Parcel of ${amountCents} cents cannot carry a fee of ${platformFeeCents}`,
    );
  }
  const scaled = Math.floor(((amountCents - platformFeeCents) * 100 * PERCENT_SCALE) / amountCents);
  return scaled / PERCENT_SCALE;
}

/** The split a new charge for the parcel carries. */
export function parcelSplitShares(parcel: ParcelAmounts, split: ParcelSplit): AsaasSplitShare[] {
  if (split.kind === "supplier_share") {
    return [{ walletId: split.walletId, percentOfNet: supplierSharePercent(parcel) }];
  }
  if (parcel.platformFeeCents === 0) {
    return [];
  }
  return [{ walletId: split.walletId, fixedCents: parcel.platformFeeCents }];
}

/** The supplier's wallet is the only one paid, with exactly the supplier's share. */
function supplierShareMatches(charge: AsaasPayment, parcel: ParcelAmounts, walletId: string) {
  const shares = charge.split ?? [];
  const percent = shares[0]?.percentualValue;
  if (shares.length !== 1 || shares[0]?.walletId !== walletId || percent == null) {
    return false;
  }
  return Math.abs(percent - supplierSharePercent(parcel)) < 1 / (2 * PERCENT_SCALE);
}

/** The charge's split pays what the parcel asks, to the wallet it asks. */
export function splitMatchesParcel(
  charge: AsaasPayment,
  parcel: ParcelAmounts,
  split: ParcelSplit,
): boolean {
  if (split.kind === "supplier_share") {
    return supplierShareMatches(charge, parcel, split.walletId);
  }
  return platformShareCents(charge, split.walletId) === parcel.platformFeeCents;
}

/** The charge asks for exactly the parcel's amount, with the parcel's split. */
export function chargeMatchesParcel(
  charge: AsaasPayment,
  parcel: ParcelAmounts,
  split: ParcelSplit,
): boolean {
  return (
    centsFromAsaasValue(charge.value) === parcel.amountCents &&
    splitMatchesParcel(charge, parcel, split)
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
