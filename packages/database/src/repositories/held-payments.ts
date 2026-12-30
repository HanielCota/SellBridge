import type { ReturnReview } from "@sellbridge/shared/escrow-release";
import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import type { ShipmentPaymentRefundReason } from "@sellbridge/shared/shipment-payments";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  orderShipments,
  orders,
  organization,
  returnClaims,
  shipmentEvents,
  shipmentPayments,
  suppliers,
} from "../schema/index.ts";
import {
  cancelledAfterDelivery,
  cancelledMaybePosted,
  type ShipmentPayment,
} from "./supplier-payments.ts";
import { returnReviewOf } from "./return-review.ts";

/** A return closed with the supplier owing the reseller, not yet paid back from the held money. */
export interface HeldReturnCredit {
  claimId: string;
  /** The credited cost plus the return label, in cents. */
  owedCents: number;
  /** When the refund was last asked of Asaas; null before the first time. */
  refundRequestedAt: Date | null;
  refundRefusedAt: Date | null;
}

/**
 * A paid parcel whose money sits in the supplier's protected Asaas account, with what decides
 * whether it is released, refunded or kept.
 */
export interface HeldPayment {
  payment: ShipmentPayment;
  tenantId: string;
  orderId: string;
  shipmentStatus: FulfillmentStatus;
  /** The first time the parcel was marked delivered; only the marketplace or the reseller can. */
  deliveredAt: Date | null;
  /** A return in review, or one closed with the supplier still owing the reseller. */
  hasOpenReturnClaim: boolean;
  returnCredit: HeldReturnCredit | null;
  /** Cancelled when the supplier may already have posted it: the team decides. */
  cancelledMaybePosted: boolean;
  /** The marketplace cancelled the sale after the delivery: the team decides. */
  cancelledAfterDelivery: boolean;
  /** The return review the marketplace reported on the order; null when there was none. */
  returnReview: ReturnReview | null;
}

const firstDeliveredAt = sql<Date | null>`(
  select min(${shipmentEvents.createdAt}) from ${shipmentEvents}
  where ${shipmentEvents.shipmentId} = ${orderShipments.id} and ${shipmentEvents.status} = 'delivered'
)`.mapWith((value: string | null) => (value === null ? null : new Date(value)));

/**
 * A return still in review, or one that ended with the supplier owing the reseller: the money
 * that would pay that debt stays held until the team decides (Guilherme, 05/12/2026), instead of
 * reaching the supplier seven days after the delivery.
 */
const openReturnClaim = sql<boolean>`exists (
  select 1 from ${returnClaims}
  where ${returnClaims.shipmentId} = ${orderShipments.id}
    and (
      ${returnClaims.status} = 'in_review'
      or (
        ${returnClaims.status} = 'credited'
        and (${returnClaims.creditedCents} is not null or ${returnClaims.supplierOwesShippingCents} > 0)
        and ${returnClaims.heldRefundedAt} is null
      )
    )
)`.mapWith(Boolean);

interface ClaimMoneyRow {
  claimId: string;
  status: string;
  creditedCents: number | null;
  supplierOwesShippingCents: number | null;
  heldRefundRequestedAt: Date | null;
  heldRefundedAt: Date | null;
  heldRefundRefusedAt: Date | null;
}

function returnCreditOf(claim: ClaimMoneyRow | null): HeldReturnCredit | null {
  if (claim === null || claim.status !== "credited" || claim.heldRefundedAt !== null) {
    return null;
  }
  const owedCents = (claim.creditedCents ?? 0) + (claim.supplierOwesShippingCents ?? 0);
  if (owedCents <= 0) {
    return null;
  }
  return {
    claimId: claim.claimId,
    owedCents,
    refundRequestedAt: claim.heldRefundRequestedAt,
    refundRefusedAt: claim.heldRefundRefusedAt,
  };
}

/**
 * Asaas payments taken and not yet released, refunded or given up on: the escrow job reads each
 * back from Asaas and decides. The least recently checked come first. With `checkedBefore`, one
 * checked since then waits for a later round, unless the team decided on it after that check.
 */
export async function listHeldPayments(
  database: Database,
  input: { limit: number; checkedBefore?: Date; paymentId?: string },
): Promise<HeldPayment[]> {
  const due =
    input.checkedBefore === undefined
      ? undefined
      : or(
          isNull(shipmentPayments.checkedAt),
          lt(shipmentPayments.checkedAt, input.checkedBefore),
          gt(shipmentPayments.teamDecisionAt, shipmentPayments.checkedAt),
        );
  const rows = await database
    .select({
      payment: shipmentPayments,
      tenantId: orderShipments.tenantId,
      orderId: orderShipments.orderId,
      shipmentStatus: orderShipments.status,
      deliveredAt: firstDeliveredAt,
      hasOpenReturnClaim: openReturnClaim,
      cancelledMaybePosted: cancelledMaybePosted(),
      cancelledAfterDelivery: cancelledAfterDelivery(),
      review: {
        returnReviewStartedAt: orders.returnReviewStartedAt,
        returnReviewEndedAt: orders.returnReviewEndedAt,
      },
      claim: {
        claimId: returnClaims.id,
        status: returnClaims.status,
        creditedCents: returnClaims.creditedCents,
        supplierOwesShippingCents: returnClaims.supplierOwesShippingCents,
        heldRefundRequestedAt: returnClaims.heldRefundRequestedAt,
        heldRefundedAt: returnClaims.heldRefundedAt,
        heldRefundRefusedAt: returnClaims.heldRefundRefusedAt,
      },
    })
    .from(shipmentPayments)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentPayments.shipmentId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    // One return per parcel at most (unique on the shipment).
    .leftJoin(returnClaims, eq(returnClaims.shipmentId, orderShipments.id))
    .where(
      and(
        eq(shipmentPayments.provider, "asaas"),
        inArray(shipmentPayments.status, ["approved", "charged_back"]),
        isNull(shipmentPayments.releasedAt),
        isNull(shipmentPayments.refundFailedAt),
        or(isNull(shipmentPayments.escrowStatus), eq(shipmentPayments.escrowStatus, "active")),
        due,
        input.paymentId === undefined ? undefined : eq(shipmentPayments.id, input.paymentId),
      ),
    )
    .orderBy(sql`${shipmentPayments.checkedAt} asc nulls first`, asc(shipmentPayments.id))
    .limit(input.limit);
  return rows.map(({ claim, review, ...row }) => ({
    ...row,
    returnCredit: returnCreditOf(claim),
    returnReview: returnReviewOf(review),
  }));
}

/**
 * Claims the refund of a return's debt from the held money, so it is asked of Asaas once. A claim
 * older than `retryAfterInMs` that Asaas never confirmed may be claimed again. False when it is
 * already refunded, refused or being asked.
 */
export async function claimReturnRefund(
  database: Database,
  input: { claimId: string; refundCents: number; now: Date; retryAfterInMs: number },
): Promise<boolean> {
  const staleBefore = new Date(input.now.getTime() - input.retryAfterInMs);
  const claimed = await database
    .update(returnClaims)
    .set({ heldRefundCents: input.refundCents, heldRefundRequestedAt: input.now })
    .where(
      and(
        eq(returnClaims.id, input.claimId),
        eq(returnClaims.status, "credited"),
        isNull(returnClaims.heldRefundedAt),
        isNull(returnClaims.heldRefundRefusedAt),
        or(
          isNull(returnClaims.heldRefundRequestedAt),
          lt(returnClaims.heldRefundRequestedAt, staleBefore),
        ),
      ),
    )
    .returning({ id: returnClaims.id });
  return claimed.length > 0;
}

/** Asaas took the refund of the return's debt: the rest of the money follows the usual rule. */
export async function markReturnRefunded(
  database: Database,
  input: { claimId: string; now: Date },
): Promise<void> {
  await database
    .update(returnClaims)
    .set({ heldRefundedAt: input.now })
    .where(and(eq(returnClaims.id, input.claimId), isNull(returnClaims.heldRefundedAt)));
}

/** Asaas refused the refund for good. True only the first time, so the team is told once. */
export async function markReturnRefundRefused(
  database: Database,
  input: { claimId: string; now: Date },
): Promise<boolean> {
  const marked = await database
    .update(returnClaims)
    .set({ heldRefundRefusedAt: input.now })
    .where(
      and(
        eq(returnClaims.id, input.claimId),
        isNull(returnClaims.heldRefundedAt),
        isNull(returnClaims.heldRefundRefusedAt),
      ),
    )
    .returning({ id: returnClaims.id });
  return marked.length > 0;
}

/**
 * Claims the release of a parcel's held money, so it is asked of Asaas once. A claim older than
 * `retryAfterInMs` whose guarantee is still active never reached Asaas and may be claimed again.
 * False when the money is already being released or refunded.
 */
export async function claimEscrowRelease(
  database: Database,
  input: { paymentId: string; now: Date; retryAfterInMs: number },
): Promise<boolean> {
  const staleBefore = new Date(input.now.getTime() - input.retryAfterInMs);
  const claimed = await database
    .update(shipmentPayments)
    .set({ releaseRequestedAt: input.now })
    .where(
      and(
        eq(shipmentPayments.id, input.paymentId),
        eq(shipmentPayments.status, "approved"),
        eq(shipmentPayments.escrowStatus, "active"),
        isNull(shipmentPayments.releasedAt),
        isNull(shipmentPayments.refundRequestedAt),
        or(
          isNull(shipmentPayments.releaseRequestedAt),
          lt(shipmentPayments.releaseRequestedAt, staleBefore),
        ),
      ),
    )
    .returning({ id: shipmentPayments.id });
  return claimed.length > 0;
}

/**
 * Claims the refund of a parcel's whole payment, so it is asked of Asaas once. A claim older than
 * `retryAfterInMs` may be made again: the caller reads the charge first, so by then Asaas would
 * already list the refund. False when the money went back, was released, is being released, or
 * the refund was already refused or just asked.
 */
export async function claimPaymentRefund(
  database: Database,
  input: {
    paymentId: string;
    reason: ShipmentPaymentRefundReason;
    now: Date;
    retryAfterInMs: number;
  },
): Promise<boolean> {
  const staleBefore = new Date(input.now.getTime() - input.retryAfterInMs);
  const claimed = await database
    .update(shipmentPayments)
    .set({
      refundReason: sql`coalesce(${shipmentPayments.refundReason}, ${input.reason})`,
      refundRequestedAt: sql`coalesce(${shipmentPayments.refundRequestedAt}, ${input.now.toISOString()}::timestamptz)`,
      refundAskedAt: input.now,
    })
    .where(
      and(
        eq(shipmentPayments.id, input.paymentId),
        eq(shipmentPayments.status, "approved"),
        isNull(shipmentPayments.releasedAt),
        isNull(shipmentPayments.refundFailedAt),
        or(
          isNull(shipmentPayments.releaseRequestedAt),
          lt(shipmentPayments.releaseRequestedAt, staleBefore),
        ),
        or(isNull(shipmentPayments.refundAskedAt), lt(shipmentPayments.refundAskedAt, staleBefore)),
      ),
    )
    .returning({ id: shipmentPayments.id });
  return claimed.length > 0;
}

/**
 * Asaas refused the refund for good, or its state there needs a person. Keeps when and why the
 * refund was first wanted. True only the first time, so the team is told once.
 */
export async function markPaymentRefundRefused(
  database: Database,
  input: { paymentId: string; reason: ShipmentPaymentRefundReason; error: string; now: Date },
): Promise<boolean> {
  const marked = await database
    .update(shipmentPayments)
    .set({
      refundReason: sql`coalesce(${shipmentPayments.refundReason}, ${input.reason})`,
      refundRequestedAt: sql`coalesce(${shipmentPayments.refundRequestedAt}, ${input.now.toISOString()}::timestamptz)`,
      refundFailedAt: input.now,
      refundError: input.error,
    })
    .where(
      and(
        eq(shipmentPayments.id, input.paymentId),
        eq(shipmentPayments.status, "approved"),
        isNull(shipmentPayments.refundFailedAt),
      ),
    )
    .returning({ id: shipmentPayments.id });
  return marked.length > 0;
}

/** Asaas confirmed the guarantee ended with the money going to the supplier. */
export async function markEscrowReleased(
  database: Database,
  input: { paymentId: string; now: Date },
): Promise<void> {
  await database
    .update(shipmentPayments)
    .set({ releasedAt: input.now, escrowStatus: "done" })
    .where(and(eq(shipmentPayments.id, input.paymentId), isNull(shipmentPayments.releasedAt)));
}

/**
 * Records the team's choice for a held payment no rule decides. Only once, and only while the
 * money is still held: false when it was already released, refunded or decided.
 */
export async function recordTeamDecision(
  database: Database,
  input: { paymentId: string; decision: "release" | "refund"; userId: string; now: Date },
): Promise<boolean> {
  const decided = await database
    .update(shipmentPayments)
    .set({
      teamDecision: input.decision,
      teamDecisionAt: input.now,
      teamDecisionByUserId: input.userId,
    })
    .where(
      and(
        eq(shipmentPayments.id, input.paymentId),
        eq(shipmentPayments.provider, "asaas"),
        eq(shipmentPayments.status, "approved"),
        isNull(shipmentPayments.teamDecision),
        isNull(shipmentPayments.releasedAt),
        isNull(shipmentPayments.refundRequestedAt),
        isNotNull(shipmentPayments.paidAt),
      ),
    )
    .returning({ id: shipmentPayments.id });
  return decided.length > 0;
}

/** Part of the money already went back: only a person can work out what is still missing. */
const PARTLY_REFUNDED = "partly_refunded";

/** Whether the team may ask Asaas again for this refused refund (`retryRefusedRefund`). */
export function isRefundRetryable(payment: ShipmentPayment): boolean {
  return (
    payment.provider === "asaas" &&
    payment.status === "approved" &&
    payment.refundFailedAt !== null &&
    payment.releasedAt === null &&
    (payment.escrowStatus === null || payment.escrowStatus === "active") &&
    payment.refundError !== PARTLY_REFUNDED
  );
}

/** A payment the team gives back by hand, with who is on each side of it. */
export interface ManualRefundCase {
  payment: ShipmentPayment;
  tenantId: string;
  orderId: string;
  orderNumber: string;
  resellerName: string;
  supplierName: string;
}

/** What the team needs to give one payment back by hand, or null when it does not exist. */
export async function findManualRefundCase(
  database: Database,
  paymentId: string,
): Promise<ManualRefundCase | null> {
  const [row] = await database
    .select({
      payment: shipmentPayments,
      tenantId: orderShipments.tenantId,
      orderId: orderShipments.orderId,
      orderNumber: orders.externalOrderId,
      resellerName: organization.name,
      supplierName: suppliers.name,
    })
    .from(shipmentPayments)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentPayments.shipmentId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(organization, eq(organization.id, orderShipments.tenantId))
    .innerJoin(suppliers, eq(suppliers.id, shipmentPayments.supplierId))
    .where(eq(shipmentPayments.id, paymentId));
  return row ?? null;
}

/**
 * Lets the escrow job ask Asaas again for a refund it refused, once the team fixed what stopped it.
 * The job reads the charge before asking, so a refund already there is never doubled. False when
 * the refund was not refused, was already asked again, or the money left meanwhile.
 */
export async function retryRefusedRefund(
  database: Database,
  input: { paymentId: string; userId: string; now: Date },
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    const [payment] = await transaction
      .select()
      .from(shipmentPayments)
      .where(eq(shipmentPayments.id, input.paymentId))
      .for("update");
    if (payment === undefined || !isRefundRetryable(payment)) {
      return false;
    }
    await transaction
      .update(shipmentPayments)
      .set({
        refundFailedAt: null,
        refundError: null,
        refundAskedAt: null,
        teamDecision: "refund",
        teamDecisionAt: input.now,
        teamDecisionByUserId: input.userId,
      })
      .where(eq(shipmentPayments.id, payment.id));
    return true;
  });
}
