import {
  cancelLateParcel,
  findLateParcelInReview,
  findManualRefundCase,
  findShipmentPayment,
  isRefundRetryable,
  listLateParcels,
  type ManualRefundCase,
  retryRefusedRefund,
} from "@sellbridge/database/repositories";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { hasStaffPermission, type StaffRole } from "@sellbridge/shared/staff-access";
import { database } from "@/lib/server/database";

/**
 * Where the refund of one parcel stands for the team: "late" (paid, not shipped in time, nobody
 * decided), "cancel_review" (late, but the marketplace is deciding on the buyer's request to
 * cancel), "refused" (Asaas said no), "asked" (on its way) or "refunded" (Asaas confirmed).
 */
export type TeamRefundState = "late" | "cancel_review" | "refused" | "asked" | "refunded";

export interface TeamRefundView {
  readonly shipmentPaymentId: string;
  readonly state: TeamRefundState;
  readonly amountCents: number;
  readonly orderNumber: string;
  readonly resellerName: string;
  readonly supplierName: string;
  /** Since when the refund is due, held, refused or asked (ISO); null once Asaas confirmed it. */
  readonly since: string | null;
  /** The button is there: a late parcel, or a refusal that may be asked again. */
  readonly actionable: boolean;
  /** Whether this member of the team may press it. */
  readonly canRefund: boolean;
}

const GONE_MESSAGE = "Pagamento não encontrado. Volte à lista e abra de novo.";
const CANCEL_REVIEW_MESSAGE =
  "O comprador pediu para cancelar e a Shopee ainda não decidiu. Espere a decisão dela antes de devolver o dinheiro.";
const ALREADY_DECIDED_MESSAGE =
  "Este envio já saiu, já foi cancelado ou o dinheiro já está voltando. Atualize a página para ver como ficou.";

async function standingOf(
  found: ManualRefundCase,
  now: Date,
): Promise<{ state: TeamRefundState; since: Date | null } | null> {
  const { payment } = found;
  if (payment.status === "refunded") {
    return { state: "refunded", since: null };
  }
  if (payment.status !== "approved") {
    return null;
  }
  if (payment.refundFailedAt !== null) {
    return { state: "refused", since: payment.refundFailedAt };
  }
  if (payment.refundRequestedAt !== null || payment.teamDecision === "refund") {
    return { state: "asked", since: payment.refundRequestedAt ?? payment.teamDecisionAt };
  }
  const [late] = await listLateParcels(database, { now, paymentId: payment.id });
  if (late !== undefined) {
    return { state: "late", since: late.dueAt };
  }
  const inReviewSince = await findLateParcelInReview(database, { now, paymentId: payment.id });
  return inReviewSince === null ? null : { state: "cancel_review", since: inReviewSince };
}

/** The refund panel of one payment, or null when there is nothing to give back. */
export async function loadTeamRefund(
  shipmentPaymentId: string,
  role: StaffRole,
): Promise<TeamRefundView | null> {
  const found = await findManualRefundCase(database, shipmentPaymentId);
  if (found?.payment.provider !== "asaas") {
    throw notFoundError(GONE_MESSAGE);
  }
  const standing = await standingOf(found, new Date());
  if (standing === null) {
    return null;
  }
  const { payment } = found;
  return {
    shipmentPaymentId: payment.id,
    state: standing.state,
    // A full refund gives back the whole charge, the payment fee included.
    amountCents: payment.amountCents + payment.payerFeeCents,
    orderNumber: found.orderNumber,
    resellerName: found.resellerName,
    supplierName: found.supplierName,
    since: standing.since?.toISOString() ?? null,
    actionable:
      standing.state === "late" || (standing.state === "refused" && isRefundRetryable(payment)),
    canRefund: hasStaffPermission(role, "settings.manage"),
  };
}

/** The same panel for a parcel of Admin › Envios; null when it was not paid through Asaas. */
export async function loadParcelTeamRefund(
  shipmentId: string,
  role: StaffRole,
): Promise<TeamRefundView | null> {
  const payment = await findShipmentPayment(database, shipmentId);
  return payment?.provider === "asaas" ? loadTeamRefund(payment.id, role) : null;
}

/**
 * The team's button. It only records: a late parcel is cancelled with the refund decided, a
 * refused refund may be asked again. The escrow job alone talks to Asaas, so pressing twice, or
 * while the job acts, never asks for the money twice.
 */
export async function refundByTeam(input: {
  shipmentPaymentId: string;
  userId: string;
  role: StaffRole;
}): Promise<TeamRefundView | null> {
  const found = await findManualRefundCase(database, input.shipmentPaymentId);
  if (found === null) {
    throw notFoundError(GONE_MESSAGE);
  }
  const now = new Date();
  const paymentId = found.payment.id;
  const wasRefused = found.payment.refundFailedAt !== null;
  const recorded = wasRefused
    ? await retryRefusedRefund(database, { paymentId, userId: input.userId, now })
    : await cancelLateParcel(database, {
        paymentId,
        orderId: found.orderId,
        now,
        cancellation: { by: "team", userId: input.userId },
      });
  if (!recorded) {
    const inReviewSince = await findLateParcelInReview(database, { now, paymentId });
    throw conflictError(inReviewSince === null ? ALREADY_DECIDED_MESSAGE : CANCEL_REVIEW_MESSAGE);
  }
  logger.info("asaas.team_refund_recorded", { shipmentPaymentId: paymentId, retry: wasRefused });
  return loadTeamRefund(paymentId, input.role);
}
