import type { FulfillmentStatus, OrderStatus } from "../schemas/index.ts";
import { lateSinceFor, overdueSince, type ShipmentTiming } from "./shipment-delay.ts";

/**
 * Paying the supplier for a parcel through the payment provider's marketplace split: the
 * reseller pays, SellBridge keeps its fee and the rest lands in the supplier's own account.
 */

/** Mercado Pago's payment statuses that this system keeps (`authorized` maps to in_process). */
export const SHIPMENT_PAYMENT_STATUSES = [
  "pending",
  "in_process",
  "approved",
  "rejected",
  "cancelled",
  "refunded",
  "charged_back",
] as const;
export type ShipmentPaymentStatus = (typeof SHIPMENT_PAYMENT_STATUSES)[number];

/** The money moved, is moving or came back: the parcel is no longer waiting to be paid. */
export const STARTED_PAYMENT_STATUSES: readonly ShipmentPaymentStatus[] = [
  "in_process",
  "approved",
  "refunded",
  "charged_back",
];

/**
 * Parcels the reseller pays the supplier for, the delivered ones included: paying is optional
 * while the parcel is prepared, so it may reach the buyer unpaid. A parcel the carrier failed to
 * deliver is left out, since its money would go straight back.
 */
export const PAYABLE_FULFILLMENT_STATUSES: readonly FulfillmentStatus[] = [
  "forwarded",
  "accepted",
  "picking",
  "ready",
  "shipped",
  "delivered",
];

/** Sales whose supplier is paid: the buyer paid, and the sale was not cancelled or returned. */
export const PAYABLE_ORDER_STATUSES: readonly OrderStatus[] = ["paid", "shipped", "delivered"];

/**
 * Why SellBridge gives the reseller's money back: the supplier did not ship in time, the parcel
 * was cancelled, came back or was never delivered, or the team decided so for money still held.
 */
export const SHIPMENT_PAYMENT_REFUND_REASONS = [
  "not_dispatched",
  "cancelled",
  "returned",
  "not_delivered",
  "team",
] as const;
export type ShipmentPaymentRefundReason = (typeof SHIPMENT_PAYMENT_REFUND_REASONS)[number];

/**
 * How a reseller pays a supplier: Pix or credit card paid in full, as the client asked (12/11/2026).
 * Never boleto, which Asaas cannot refund (decided 18/11/2026).
 */
export const SUPPLIER_PAY_METHODS = ["PIX", "CREDIT_CARD"] as const;
export type SupplierPayMethod = (typeof SUPPLIER_PAY_METHODS)[number];

/**
 * SellBridge's fee on every supplier payment: 4%, in basis points. Fixed in code, with no admin
 * setting (decided 22/11/2026); a payment keeps the rate it was charged with.
 */
export const PAYMENT_FEE_BASIS_POINTS = 400;
const MAX_PAYMENT_FEE_BASIS_POINTS = 3000;
const BASIS_POINTS_PER_WHOLE = 10_000;

export class InvalidPaymentFeeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPaymentFeeError";
  }
}

/**
 * SellBridge's share of a supplier payment. The contract takes it from the products' price only:
 * the amount is each item's cost times its quantity, never the order's shipping.
 *
 * @param amountCents - What the reseller pays for the products, in cents. A positive integer.
 * @param feeBasisPoints - The fee rate, between 0 and 3000 (30%).
 * @returns The share in cents, rounded half up, never above the amount.
 * @throws {InvalidPaymentFeeError} When the amount or the rate is out of range or not an integer.
 */
export function platformFeeCents(amountCents: number, feeBasisPoints: number): number {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new InvalidPaymentFeeError(`Payment amount must be a positive integer: ${amountCents}`);
  }
  if (
    !Number.isInteger(feeBasisPoints) ||
    feeBasisPoints < 0 ||
    feeBasisPoints > MAX_PAYMENT_FEE_BASIS_POINTS
  ) {
    throw new InvalidPaymentFeeError(`Payment fee out of range: ${feeBasisPoints}`);
  }
  return Math.round((amountCents * feeBasisPoints) / BASIS_POINTS_PER_WHOLE);
}

/**
 * Maps a provider payment status to the one kept here; unknown values (new ones the provider
 * may add) stay pending, never paid.
 */
export function shipmentPaymentStatusFrom(providerStatus: string): ShipmentPaymentStatus {
  if (providerStatus === "authorized" || providerStatus === "in_mediation") {
    return "in_process";
  }
  const known = SHIPMENT_PAYMENT_STATUSES.find((status) => status === providerStatus);
  return known ?? "pending";
}

/** What the order shows about paying the supplier, the same on both sides. */
export type SupplierPaymentBadge =
  | { kind: "paid"; paidAt: string; method: string | null }
  | { kind: "waiting" }
  /** Mercado Pago is still analysing the payment: nobody should pay again meanwhile. */
  | { kind: "reviewing" }
  /**
   * The money is on its way back: SellBridge asked the provider for it, or the parcel was
   * cancelled or came back and the next refund round asks for it.
   */
  | { kind: "refunding" }
  /** The reseller cancelled after the supplier accepted: the team checks before any money moves. */
  | { kind: "held" }
  /** The money went back; `refundedAt` is known when SellBridge asked for the refund. */
  | { kind: "refunded"; refundedAt: string | null }
  /** The supplier has no account that receives through SellBridge yet. */
  | { kind: "no_account" }
  /** Paying suppliers through SellBridge is not switched on (Asaas not configured). */
  | { kind: "not_offered" };

/** What decides the badge: the payment's status and dates, as ISO strings. */
export interface SupplierPaymentBadgeInput {
  status: ShipmentPaymentStatus;
  paidAt: string | null;
  method: string | null;
  /** When SellBridge asked for the refund, or null when it did not. */
  refundRequestedAt?: string | null;
}

/** What happened to the paid parcel, for the screens that show it. */
export interface PaidParcelFate {
  /** Cancelled or back with the supplier: the reseller is owed the money. */
  endedWithoutDelivery: boolean;
  /** The team settles it by hand (cancelled when the supplier may have posted it). */
  heldForTeam: boolean;
  /** The money already went to the supplier: Asaas released it, or the team chose to. */
  moneyReleased: boolean;
}

/** A paid parcel whose money goes back, or waits for the team, instead of going to the supplier. */
function returningBadge(
  payment: SupplierPaymentBadgeInput,
  parcel: PaidParcelFate | undefined,
): SupplierPaymentBadge | null {
  if (payment.status !== "approved") {
    return null;
  }
  if ((payment.refundRequestedAt ?? null) !== null) {
    return { kind: "refunding" };
  }
  // Released money is not on its way back: the supplier was paid, whatever became of the parcel.
  if (parcel?.moneyReleased === true) {
    return null;
  }
  if (parcel?.heldForTeam === true) {
    return { kind: "held" };
  }
  if (payment.paidAt !== null && parcel?.endedWithoutDelivery === true) {
    return { kind: "refunding" };
  }
  return null;
}

/**
 * The badge for a parcel: under review while Mercado Pago analyses it, paid once approved, being
 * refunded once SellBridge asked for the money back, refunded once it went back, waiting while
 * the supplier can receive here; otherwise, that it has no account, or that paying suppliers
 * through SellBridge is not switched on at all.
 */
export function supplierPaymentBadge(input: {
  payment: SupplierPaymentBadgeInput | null;
  supplierReceivesHere: boolean;
  /** False while SellBridge does not take supplier payments at all; true when omitted. */
  paymentsOffered?: boolean;
  /** What happened to the parcel; omitted where the screen does not show it. */
  parcel?: PaidParcelFate;
}): SupplierPaymentBadge {
  const { payment } = input;
  const refundRequestedAt = payment?.refundRequestedAt ?? null;
  const returning = payment === null ? null : returningBadge(payment, input.parcel);
  if (returning !== null) {
    return returning;
  }
  if (payment?.status === "approved" && payment.paidAt !== null) {
    return { kind: "paid", paidAt: payment.paidAt, method: payment.method };
  }
  if (payment?.status === "refunded" || payment?.status === "charged_back") {
    return { kind: "refunded", refundedAt: refundRequestedAt };
  }
  if (payment?.status === "in_process") {
    return { kind: "reviewing" };
  }
  if (input.supplierReceivesHere) {
    return { kind: "waiting" };
  }
  if (input.paymentsOffered === false) {
    return { kind: "not_offered" };
  }
  return { kind: "no_account" };
}

const HOUR_IN_MS = 3_600_000;
/** Tolerance after the dispatch deadline before SellBridge gives the money back. */
export const REFUND_GRACE_AFTER_DEADLINE_IN_HOURS = 24;
/** The supplier always has this long after being paid, even when the deadline came earlier. */
export const REFUND_MINIMUM_AFTER_PAYMENT_IN_HOURS = 48;
const DISPATCH_PENDING_STATUSES: ReadonlySet<ShipmentTiming["status"]> = new Set([
  "forwarded",
  "accepted",
  "picking",
  "ready",
]);

/**
 * The refund clock counts a posting date from the end of its day, even though the late badge
 * turns at the exact posting time: the refund timing is a money rule decided on its own.
 */
function refundClockStartsAt(timing: ShipmentTiming): Date | null {
  if (timing.dispatchDeadlineAt !== null) {
    return overdueSince(timing.dispatchDeadlineAt);
  }
  // An open request to cancel hides the delay from the supplier; it never brings money forward.
  return lateSinceFor({ ...timing, cancelRequested: false }, "dispatch_overdue");
}

/** A parcel's timing with the posting date its supplier reads on the screen. */
export interface LateRefundTiming extends ShipmentTiming {
  /** The marketplace's date, or the one from its cutoff time while that rule is on. */
  shownDeadlineAt: Date | null;
  cancelRequested: boolean;
}

/**
 * When a paid parcel still with the supplier must be refunded: 24 hours after its dispatch
 * deadline (Mercado Livre's posting date, or the supplier's own dispatch time from the forward),
 * and never earlier than 48 hours after the payment (Guilherme, 2026-11-15) nor than 24 hours
 * after the posting date the supplier reads, when that one is later (Guilherme, 2026-12-28).
 */
export function supplierPaymentRefundDueAt(timing: LateRefundTiming, paidAt: Date): Date {
  const minimum = paidAt.getTime() + REFUND_MINIMUM_AFTER_PAYMENT_IN_HOURS * HOUR_IN_MS;
  const shownUntil = timing.shownDeadlineAt === null ? null : overdueSince(timing.shownDeadlineAt);
  const missedDeadlines = [refundClockStartsAt(timing), shownUntil].filter(
    (deadline) => deadline !== null,
  );
  const afterGrace = missedDeadlines.map(
    (deadline) => deadline.getTime() + REFUND_GRACE_AFTER_DEADLINE_IN_HOURS * HOUR_IN_MS,
  );
  return new Date(Math.max(minimum, ...afterGrace));
}

/**
 * Past this long after the refund was due, the team checks a late parcel before its money goes
 * back: SellBridge should have acted days ago, so something kept it from doing so.
 */
export const AUTOMATIC_LATE_REFUND_WINDOW_IN_DAYS = 3;

/** Whether a late parcel is still refunded without the team (`AUTOMATIC_LATE_REFUND_WINDOW_IN_DAYS`). */
export function isLateRefundAutomatic(dueAt: Date, now: Date): boolean {
  const windowInMs = AUTOMATIC_LATE_REFUND_WINDOW_IN_DAYS * 24 * HOUR_IN_MS;
  return now.getTime() - dueAt.getTime() <= windowInMs;
}

/**
 * When a paid parcel still out of stock is cancelled: once its posting deadline is missed, with
 * no extra day (past it the marketplace already counts the sale as late), and never earlier than
 * 48 hours after the payment (Guilherme, 20/12/2026). A posting date holds for its whole day, as
 * the cancellation sweep counts it.
 */
export function outOfStockCancelAt(timing: ShipmentTiming, paidAt: Date): Date {
  const minimum = paidAt.getTime() + REFUND_MINIMUM_AFTER_PAYMENT_IN_HOURS * HOUR_IN_MS;
  const lateSince = refundClockStartsAt(timing);
  if (lateSince === null) {
    return new Date(minimum);
  }
  return new Date(Math.max(lateSince.getTime(), minimum));
}

/** Whether a paid parcel still out of stock is cancelled now (`outOfStockCancelAt`). */
export function outOfStockCancelDue(input: {
  timing: ShipmentTiming;
  paidAt: Date;
  now: Date;
}): boolean {
  if (!DISPATCH_PENDING_STATUSES.has(input.timing.status)) {
    return false;
  }
  return input.now >= outOfStockCancelAt(input.timing, input.paidAt);
}

/**
 * Why a paid parcel's money goes back to the reseller now, or null while it stays with the
 * supplier: cancelled or back with the supplier at once, still unshipped once the refund is due.
 * A parcel the carrier failed to deliver (`not_delivered`) is never refunded here: the supplier
 * shipped it, so the team looks at it instead. Nor is one the supplier was told not to post,
 * while the marketplace decides on the buyer's request to cancel.
 */
export function supplierPaymentRefundReason(input: {
  timing: LateRefundTiming;
  paidAt: Date;
  now: Date;
}): ShipmentPaymentRefundReason | null {
  const { status } = input.timing;
  if (status === "cancelled") {
    return "cancelled";
  }
  if (status === "returned") {
    return "returned";
  }
  if (!DISPATCH_PENDING_STATUSES.has(status) || input.timing.cancelRequested) {
    return null;
  }
  if (input.now < supplierPaymentRefundDueAt(input.timing, input.paidAt)) {
    return null;
  }
  return "not_dispatched";
}

/**
 * Why a cancelled parcel's payment keeps it from going back to the supplier: its money is coming
 * back to the reseller, waits for the team, or already came back.
 */
export type ReforwardBlock = "money_returning" | "held_for_team" | "money_returned";

/** The payment fields that decide whether a cancelled parcel may be re-forwarded. */
export interface ReforwardPaymentInput {
  status: ShipmentPaymentStatus;
  refundRequestedAt: Date | null;
  refundFailedAt: Date | null;
  refundHeldAt: Date | null;
  releasedAt: Date | null;
  escrowStatus: "active" | "done" | null;
  teamDecision: "release" | "refund" | null;
}

/**
 * Whether a cancelled parcel may go back to its supplier, judged by its payment. A paid parcel
 * that is cancelled owes the money back to the reseller, so it never returns to the supplier with
 * that payment: re-forwarding it would leave the supplier waiting for a payment the reseller can
 * no longer make (one payment per parcel, and a refunded one stays closed). Allowed when nothing
 * was paid, or when the money already went to the supplier.
 */
export function reforwardBlockFor(payment: ReforwardPaymentInput | null): ReforwardBlock | null {
  if (payment === null) {
    return null;
  }
  if (payment.status === "refunded" || payment.status === "charged_back") {
    return "money_returned";
  }
  if (payment.status !== "approved") {
    return null;
  }
  if (payment.refundRequestedAt !== null || payment.refundFailedAt !== null) {
    return "money_returning";
  }
  const released =
    payment.releasedAt !== null ||
    payment.escrowStatus === "done" ||
    payment.teamDecision === "release";
  if (released) {
    return null;
  }
  if (payment.refundHeldAt !== null) {
    return "held_for_team";
  }
  return "money_returning";
}

/** What the reseller reads when a cancelled parcel cannot go back to its supplier. */
export const REFORWARD_BLOCK_MESSAGES: Record<ReforwardBlock, string> = {
  money_returning:
    "Este envio não pode ser reencaminhado: o pagamento ao fornecedor está voltando para você.",
  held_for_team:
    "Este envio não pode ser reencaminhado enquanto a equipe do SellBridge confere o pagamento ao fornecedor.",
  money_returned:
    "Este envio não pode ser reencaminhado: o pagamento ao fornecedor já voltou para você.",
};
