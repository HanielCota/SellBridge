/**
 * When money a reseller paid into a supplier's protected (escrow) account is released to the
 * supplier, given back to the reseller, or kept waiting. The gateway holds the money; SellBridge
 * only decides when to ask for the release or the refund.
 */
import type { FulfillmentStatus } from "../schemas/fulfillment.ts";

/** Days after the confirmed delivery before the supplier gets the money (Guilherme, 15/11/2026). */
export const ESCROW_RELEASE_DELAY_IN_DAYS = 7;
/**
 * The gateway's own deadline: past it, the held money goes to the supplier on its own. It only
 * keeps a payment from being stuck forever when no delivery is ever confirmed.
 */
export const ESCROW_SAFETY_DEADLINE_IN_DAYS = 30;
/** How long before that deadline a parcel still held without a decision is shown to the team. */
export const ESCROW_ATTENTION_BEFORE_DEADLINE_IN_DAYS = 5;

const DAY_IN_MS = 24 * 60 * 60 * 1000;

/** Parcel outcomes that give the whole payment back to the reseller before any release. */
const REFUNDED_SHIPMENT_STATUSES = ["cancelled", "not_delivered", "returned"] as const;
type RefundedShipmentStatus = (typeof REFUNDED_SHIPMENT_STATUSES)[number];

/**
 * A return that ended with the supplier owing the reseller, not yet paid back from this parcel's
 * held money.
 */
export interface ReturnCreditHold {
  /** What the supplier owes: the credited cost plus the return label, in cents. */
  readonly owedCents: number;
  /** The gateway refused the automatic refund: the team settles it by hand. */
  readonly refundRefused: boolean;
}

/** The guarantee as the gateway reports it; null until the payment is received. */
export interface EscrowGuarantee {
  readonly status: "active" | "done";
  readonly expiresAt: Date;
}

/** A buyer's return the marketplace is, or was, reviewing. */
export interface ReturnReview {
  readonly startedAt: Date;
  /** Null while the marketplace has not decided. */
  readonly endedAt: Date | null;
}

export interface EscrowHoldState {
  readonly shipmentStatus: FulfillmentStatus;
  /** The first delivery confirmed by the marketplace or the reseller; never by the supplier. */
  readonly deliveredAt: Date | null;
  /** A return in review, or one closed with the supplier still owing the reseller. */
  readonly hasOpenReturnClaim: boolean;
  /** The debt of a return closed with the supplier owing, still to come out of the held money. */
  readonly returnCredit: ReturnCreditHold | null;
  /**
   * Cancelled when the supplier may have posted already (by the reseller after the accept, or by
   * the marketplace after it reported a split order as sent), so the team decides instead of an
   * automatic refund (Guilherme, 16/11/2026 and 23/12/2026).
   */
  readonly cancelledMaybePosted: boolean;
  /** The marketplace cancelled the sale after the delivery: the product may be on its way back. */
  readonly cancelledAfterDelivery: boolean;
  /** The return review the marketplace reported on the order (Shopee); null when there was none. */
  readonly returnReview: ReturnReview | null;
  readonly hasChargeback: boolean;
  /** What the team chose on the Problemas page for a case no rule covers. */
  readonly teamDecision: "release" | "refund" | null;
  readonly escrow: EscrowGuarantee | null;
  readonly now: Date;
}

export type EscrowAction =
  | { readonly kind: "release" }
  | { readonly kind: "refund"; readonly reason: RefundedShipmentStatus | "team" }
  /** Gives the reseller back what the supplier owes for a return, from the held money. */
  | { readonly kind: "return_refund"; readonly owedCents: number }
  | {
      readonly kind: "wait";
      readonly reason: "not_delivered_yet" | "release_delay" | "escrow_not_started";
      /** When to look again; null when it depends on an event, not on time. */
      readonly until: Date | null;
    }
  | {
      readonly kind: "paused";
      readonly reason:
        | "return_claim"
        | "return_refund_refused"
        | "chargeback"
        | "cancelled_after_accept"
        | "cancelled_after_delivery"
        | "return_review";
    }
  | { readonly kind: "finished" };

function refundedStatus(status: FulfillmentStatus): RefundedShipmentStatus | null {
  return REFUNDED_SHIPMENT_STATUSES.find((refunded) => refunded === status) ?? null;
}

/** How long an ended review stopped the release delay, which only runs from the delivery on. */
function reviewPauseInMs(deliveredAt: Date, review: ReturnReview | null): number {
  if (review === null || review.endedAt === null) {
    return 0;
  }
  const pausedFrom = Math.max(deliveredAt.getTime(), review.startedAt.getTime());
  return Math.max(0, review.endedAt.getTime() - pausedFrom);
}

/**
 * The day the supplier gets the money: the confirmed delivery plus the release delay, which stands
 * still while the marketplace reviews a return (Guilherme, 26/12/2026). Only meaningful once the
 * review ended: an open one has no release day.
 */
export function escrowReleaseDueAt(
  deliveredAt: Date,
  returnReview: ReturnReview | null = null,
): Date {
  const pauseInMs = reviewPauseInMs(deliveredAt, returnReview);
  return new Date(deliveredAt.getTime() + ESCROW_RELEASE_DELAY_IN_DAYS * DAY_IN_MS + pauseInMs);
}

/** Whether the marketplace is still deciding the buyer's return. */
export function isReturnReviewOpen(returnReview: ReturnReview | null): boolean {
  return returnReview !== null && returnReview.endedAt === null;
}

function teamAction(state: EscrowHoldState): EscrowAction | null {
  if (state.teamDecision === "refund") {
    return { kind: "refund", reason: "team" };
  }
  if (state.teamDecision !== "release") {
    return null;
  }
  if (state.escrow === null) {
    return { kind: "wait", reason: "escrow_not_started", until: null };
  }
  return { kind: "release" };
}

function deliveryAction(state: EscrowHoldState): EscrowAction {
  if (state.shipmentStatus !== "delivered" || state.deliveredAt === null) {
    return { kind: "wait", reason: "not_delivered_yet", until: null };
  }
  const dueAt = escrowReleaseDueAt(state.deliveredAt, state.returnReview);
  if (state.now.getTime() < dueAt.getTime()) {
    return { kind: "wait", reason: "release_delay", until: dueAt };
  }
  // A card payment is held only once the gateway counts it as received, which can come later.
  if (state.escrow === null) {
    return { kind: "wait", reason: "escrow_not_started", until: null };
  }
  return { kind: "release" };
}

/**
 * A return closed with the supplier owing is paid back from the held money as soon as the gateway
 * holds it (Guilherme, 05/12/2026); a refund the gateway refused waits for the team.
 */
function returnCreditAction(state: EscrowHoldState, credit: ReturnCreditHold): EscrowAction {
  if (credit.refundRefused) {
    return { kind: "paused", reason: "return_refund_refused" };
  }
  if (state.escrow === null) {
    return { kind: "wait", reason: "escrow_not_started", until: null };
  }
  return { kind: "return_refund", owedCents: credit.owedCents };
}

/**
 * Decides what to do with a paid parcel's held money right now.
 *
 * @remarks
 * Order matters: a guarantee the gateway already ended stays ended; a card dispute stops
 * everything; the team's choice wins over the rules; a parcel cancelled when the supplier may have
 * posted it pauses for the team; a cancelled, undelivered or returned parcel is refunded;
 * a return closed with the supplier owing gives that part back; an open return claim pauses, and
 * so does a sale the marketplace cancelled after the delivery or one whose return it is reviewing;
 * otherwise the money is released once the delivery is confirmed and the release delay has passed.
 */
export function escrowActionFor(state: EscrowHoldState): EscrowAction {
  if (state.escrow?.status === "done") {
    return { kind: "finished" };
  }
  if (state.hasChargeback) {
    return { kind: "paused", reason: "chargeback" };
  }
  const chosen = teamAction(state);
  if (chosen !== null) {
    return chosen;
  }
  if (state.shipmentStatus === "cancelled" && state.cancelledMaybePosted) {
    return { kind: "paused", reason: "cancelled_after_accept" };
  }
  const refunded = refundedStatus(state.shipmentStatus);
  if (refunded !== null) {
    return { kind: "refund", reason: refunded };
  }
  if (state.returnCredit !== null) {
    return returnCreditAction(state, state.returnCredit);
  }
  if (state.hasOpenReturnClaim) {
    return { kind: "paused", reason: "return_claim" };
  }
  if (state.cancelledAfterDelivery) {
    return { kind: "paused", reason: "cancelled_after_delivery" };
  }
  if (isReturnReviewOpen(state.returnReview)) {
    return { kind: "paused", reason: "return_review" };
  }
  return deliveryAction(state);
}

/**
 * Whether a guarantee still held without release or refund is close to the gateway's deadline,
 * after which the money goes to the supplier on its own: the team has to look at it.
 */
export function escrowNeedsAttention(state: EscrowHoldState): boolean {
  if (state.escrow === null || state.escrow.status === "done") {
    return false;
  }
  const action = escrowActionFor(state);
  if (action.kind === "release" || action.kind === "refund" || action.kind === "return_refund") {
    return false;
  }
  const attentionFrom =
    state.escrow.expiresAt.getTime() - ESCROW_ATTENTION_BEFORE_DEADLINE_IN_DAYS * DAY_IN_MS;
  return state.now.getTime() >= attentionFrom;
}

/** How a return's debt comes out of a held payment. */
export interface ReturnRefundShares {
  /** Given back to the reseller: the debt, up to the whole payment. */
  readonly refundCents: number;
  /** The part of SellBridge's fee that goes back with it, so the supplier pays no fee on it. */
  readonly platformShareCents: number;
  /** What the payment could not cover: the team settles it with the supplier. */
  readonly uncoveredCents: number;
}

/**
 * Splits a return's debt over the held payment: the reseller gets the debt back up to the whole
 * payment, and SellBridge's fee goes back in proportion to the part refunded, as marketplaces do
 * on a return (Guilherme, 06/12/2026: "Devolve a taxa").
 *
 * @param input.amountCents - The whole payment, in cents; more than zero.
 * @param input.platformFeeCents - SellBridge's fee on it, in cents; between zero and the payment.
 * @param input.owedCents - What the supplier owes for the return, in cents; more than zero.
 * @throws {RangeError} When an amount is not a whole number of cents in its range.
 */
export function returnRefundShares(input: {
  amountCents: number;
  platformFeeCents: number;
  owedCents: number;
}): ReturnRefundShares {
  const { amountCents, platformFeeCents, owedCents } = input;
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new RangeError(`Held payment amount must be positive cents: ${amountCents}`);
  }
  if (
    !Number.isSafeInteger(platformFeeCents) ||
    platformFeeCents < 0 ||
    platformFeeCents > amountCents
  ) {
    throw new RangeError(`Platform fee must be cents within the payment: ${platformFeeCents}`);
  }
  if (!Number.isSafeInteger(owedCents) || owedCents <= 0) {
    throw new RangeError(`Return debt must be positive cents: ${owedCents}`);
  }
  const refundCents = Math.min(owedCents, amountCents);
  const platformShareCents = Math.round((platformFeeCents * refundCents) / amountCents);
  return { refundCents, platformShareCents, uncoveredCents: owedCents - refundCents };
}
