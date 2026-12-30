import {
  findOpenSupportTicketForOrder,
  findPayableShipment,
  findPreparationHold,
  listShipmentPaymentSummaries,
  type PayableShipment,
  type ShipmentPaymentSummary,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import { notFoundError } from "@sellbridge/shared/errors";
import type { FulfillmentStatus, OrderStatus } from "@sellbridge/shared/schemas";
import {
  reforwardBlockFor,
  supplierPaymentBadge,
  type PaidParcelFate,
  type SupplierPaymentBadge,
} from "@sellbridge/shared/shipment-payments";
import { database } from "@/lib/server/database";
import { manualRefundLastMoment } from "@sellbridge/payments/asaas";
import type { PaymentProviderName } from "@sellbridge/shared/payment-accounts";
import { asaasContext, receivingAccountsOf } from "./asaas.server";
import { asaasPayOptions, type PayOptions } from "./asaas-checkout.server";
import { checkoutRefusal, isOwedAfterDispatch, providerOfParcel } from "./payment-policy.server";
import { resellerPricing } from "./reseller-price.server";
import { isParcelEligibleForPayment, isParcelPaymentDue } from "./payment-due";

function badgeFor(
  summary: Omit<ShipmentPaymentSummary, "fate"> | undefined,
  supplierReceivesHere: boolean,
  parcel?: PaidParcelFate,
): SupplierPaymentBadge {
  const paymentsOffered = asaasContext() !== null;
  return supplierPaymentBadge({
    payment:
      summary === undefined
        ? null
        : {
            status: summary.status,
            paidAt: summary.paidAt?.toISOString() ?? null,
            method: summary.paymentMethod,
            refundRequestedAt: summary.refundRequestedAt?.toISOString() ?? null,
          },
    supplierReceivesHere,
    paymentsOffered,
    ...(parcel === undefined ? {} : { parcel }),
  });
}

/** Parcels whose money is owed back to the reseller: cancelled, or back with the supplier. */
const ENDED_WITHOUT_DELIVERY: ReadonlySet<string> = new Set(["cancelled", "returned"]);

/**
 * What happened to the paid parcel: ended without a delivery, and whether the team settles it
 * (cancelled when the supplier may have posted it, or the sale cancelled after the delivery, and
 * no refund was asked for yet).
 */
function parcelFate(payable: PayableShipment): PaidParcelFate {
  return fateOf({
    shipmentStatus: payable.status,
    cancelledMaybePosted: payable.cancelledMaybePosted,
    cancelledAfterDelivery: payable.cancelledAfterDelivery,
    refundRequestedAt: payable.payment?.refundRequestedAt ?? null,
    refundHeldAt: payable.payment?.refundHeldAt ?? null,
    releasedAt: payable.payment?.releasedAt ?? null,
    escrowStatus: payable.payment?.escrowStatus ?? null,
    teamDecision: payable.payment?.teamDecision ?? null,
  });
}

/** The same fate for the supplier's list and order window, read from the payment summary. */
function summaryFate(summary: ShipmentPaymentSummary): PaidParcelFate {
  return fateOf({ ...summary.fate, refundRequestedAt: summary.refundRequestedAt });
}

function fateOf(parcel: {
  shipmentStatus: string;
  cancelledMaybePosted: boolean;
  cancelledAfterDelivery: boolean;
  refundRequestedAt: Date | null;
  refundHeldAt: Date | null;
  releasedAt: Date | null;
  escrowStatus: string | null;
  teamDecision: string | null;
}): PaidParcelFate {
  const refundAsked = parcel.refundRequestedAt !== null;
  const teamSettles = parcel.cancelledMaybePosted || parcel.cancelledAfterDelivery;
  return {
    endedWithoutDelivery: ENDED_WITHOUT_DELIVERY.has(parcel.shipmentStatus),
    heldForTeam: parcel.refundHeldAt !== null || (teamSettles && !refundAsked),
    moneyReleased:
      parcel.releasedAt !== null ||
      parcel.escrowStatus === "done" ||
      parcel.teamDecision === "release",
  };
}

/** The payment badge of each parcel of one supplier, for its order list. */
export async function supplierPaymentBadges(input: {
  supplierId: string;
  shipmentIds: readonly string[];
}): Promise<Map<string, SupplierPaymentBadge>> {
  const [summaries, accounts] = await Promise.all([
    listShipmentPaymentSummaries(database, input.shipmentIds),
    receivingAccountsOf(input.supplierId),
  ]);
  const linked = accounts.receiving.provider !== null;
  return new Map(
    input.shipmentIds.map((id) => {
      const summary = summaries.get(id);
      return [
        id,
        badgeFor(summary, linked, summary === undefined ? undefined : summaryFate(summary)),
      ];
    }),
  );
}

/** A parcel of the reseller's orders list, with what the list needs to tell it is still unpaid. */
export interface ListedParcel {
  readonly id: string;
  readonly supplierId: string;
  readonly catalogKind: "seller" | "supplier";
  readonly shipmentStatus: FulfillmentStatus;
  readonly orderStatus: OrderStatus;
  readonly hasPayableAmount: boolean;
}

/**
 * The parcels of the reseller's orders list whose supplier still waits for the reseller's
 * payment, by the same badge the order window shows. One read of the payments for the whole page
 * and one of the receiving accounts per supplier.
 */
export async function resellerPaymentDueParcels(
  parcels: readonly ListedParcel[],
): Promise<ReadonlySet<string>> {
  const supplierParcels = parcels.filter(isParcelEligibleForPayment);
  if (supplierParcels.length === 0) {
    return new Set();
  }
  const supplierIds = [...new Set(supplierParcels.map((parcel) => parcel.supplierId))];
  const [summaries, receiving] = await Promise.all([
    listShipmentPaymentSummaries(
      database,
      supplierParcels.map((parcel) => parcel.id),
    ),
    Promise.all(
      supplierIds.map(async (supplierId) => {
        const accounts = await receivingAccountsOf(supplierId);
        return [supplierId, accounts.receiving.provider !== null] as const;
      }),
    ),
  ]);
  const receivesHere = new Map(receiving);
  const due = supplierParcels.filter((parcel) => {
    const summary = summaries.get(parcel.id);
    const fate = summary === undefined ? undefined : summaryFate(summary);
    const badge = badgeFor(summary, receivesHere.get(parcel.supplierId) === true, fate);
    return isParcelPaymentDue({
      ...parcel,
      badge,
    });
  });
  return new Set(due.map((parcel) => parcel.id));
}

/**
 * A refund Asaas refused is made by the team by hand, and the reseller asks for it through a
 * support ticket: the order to open it about, the ticket already open on it, and the day Asaas
 * stops holding the money. Null for every other payment.
 */
async function manualRefundView(tenantId: string, payable: PayableShipment) {
  const { payment } = payable;
  if (payment?.provider !== "asaas" || payment.status !== "approved") {
    return null;
  }
  if (payment.refundFailedAt === null) {
    return null;
  }
  const ticketId = await findOpenSupportTicketForOrder(database, {
    tenantId,
    orderId: payable.orderId,
  });
  const now = new Date();
  const askUntil = manualRefundLastMoment(payment);
  return {
    orderId: payable.orderId,
    orderName: payable.externalOrderId,
    ticketId,
    // Only a guarantee Asaas reported has a day the money leaves; without one there is no date.
    askUntil: askUntil?.toISOString() ?? null,
    /** Asaas already released the money to the supplier: it is no longer protected. */
    releasedToSupplier: askUntil !== null && now.getTime() > askUntil.getTime(),
  };
}

/**
 * Why SellBridge gave (or is giving) the reseller's money back, and whether the provider refused.
 * A paid parcel that was cancelled or came back is owed back even before the refund round asks.
 */
function refundView(payable: PayableShipment, badge: SupplierPaymentBadge) {
  const { payment } = payable;
  if (payment?.refundRequestedAt != null) {
    return { reason: payment.refundReason, failed: payment.refundFailedAt !== null };
  }
  if (badge.kind !== "refunding") {
    return null;
  }
  return {
    reason: payment?.refundReason ?? (payable.status === "returned" ? "returned" : "cancelled"),
    failed: false,
  } as const;
}

const SETTLED_BADGES: ReadonlySet<SupplierPaymentBadge["kind"]> = new Set([
  "paid",
  "held",
  "refunding",
  "refunded",
]);

/**
 * What was paid once the payment settled, the payment fee included (an older checkout may have
 * charged another amount); the products' price before.
 */
function shownAmountCents(payable: PayableShipment, badge: SupplierPaymentBadge): number {
  if (payable.payment !== null && SETTLED_BADGES.has(badge.kind)) {
    return payable.payment.amountCents + payable.payment.payerFeeCents;
  }
  return payable.amountCents;
}

/** What paying by Pix or card costs now, fee included; null when the reseller cannot pay here. */
async function payOptionsOf(
  canPay: boolean,
  provider: PaymentProviderName | null,
  account: SupplierPaymentAccount | null,
  amountCents: number,
): Promise<PayOptions | null> {
  if (!canPay || provider !== "asaas" || account === null) {
    return null;
  }
  return asaasPayOptions(account, amountCents);
}

/** The buyer already has the parcel: paying now holds nothing "until the delivery". */
function isPaidAfterDelivery(payable: PayableShipment): boolean {
  return payable.status === "delivered" && (payable.payment?.paidAt ?? null) === null;
}

async function resellerPriceOf(payable: PayableShipment): Promise<number> {
  const priceOf = await resellerPricing([payable.supplierId]);
  return priceOf(payable.supplierId, payable.amountCents);
}

/** What the reseller sees about paying the supplier of one parcel. */
export async function loadResellerSupplierPayment(input: { tenantId: string; shipmentId: string }) {
  const payable = await findPayableShipment(database, input);
  if (payable === null) {
    throw notFoundError("Envio não encontrado. Atualize a página do pedido e tente de novo.");
  }
  const accounts = await receivingAccountsOf(payable.supplierId);
  const provider = providerOfParcel(payable, accounts);
  const linked = provider !== null;
  const summary =
    payable.payment === null
      ? undefined
      : {
          status: payable.payment.status,
          paidAt: payable.payment.paidAt,
          paymentMethod: payable.payment.paymentMethod,
          refundRequestedAt: payable.payment.refundRequestedAt,
        };
  const fate = parcelFate(payable);
  const badge = badgeFor(summary, linked, fate);
  const refusal = checkoutRefusal(payable, linked);
  const canPay = badge.kind === "waiting" && refusal === null;
  /** Unpaid, already on its way or delivered, and the supplier still has nowhere to receive. */
  const owedWithoutAccount = badge.kind === "no_account" && isOwedAfterDispatch(payable);
  const [preparationHold, manualRefund, payOptions, owedCents] = await Promise.all([
    findPreparationHold(database, input.shipmentId),
    manualRefundView(input.tenantId, payable),
    payOptionsOf(canPay, provider, accounts.asaas, payable.amountCents),
    owedWithoutAccount ? resellerPriceOf(payable) : null,
  ]);
  return {
    /** The team gives this payment back by hand; the reseller asks through a ticket. */
    manualRefund,
    /** Why the supplier may not prepare the parcel yet; null when it may. */
    preparationHold,
    amountCents: shownAmountCents(payable, badge),
    badge,
    delivered: payable.status === "delivered",
    canPay,
    /** What the reseller will pay once the supplier can receive; null when that is not the case. */
    owedCents,
    /** Pix and card each with its fee on top of `amountCents`; null when not paid on Asaas here. */
    payOptions,
    refusal,
    refund: refundView(payable, badge),
    /** How the reseller paid ("PIX", "CREDIT_CARD"…), which says how the money comes back. */
    paymentMethod: payable.payment?.paymentMethod ?? null,
    /** The money already went to the supplier: nothing is held for the reseller any more. */
    moneyReleased: fate.moneyReleased,
    /**
     * Held until delivery (Asaas): the reseller sees the protection seal. Never for a supplier's
     * own Asaas account, paid straight by split, nor for a parcel paid after it was delivered.
     */
    protectedPayment:
      provider === "asaas" &&
      !isPaidAfterDelivery(payable) &&
      payable.payment?.directToSupplier !== true &&
      accounts.asaas?.ownAccount !== true,
    provider,
    /** Why the cancelled parcel cannot go back to its supplier; null when it can, or is not cancelled. */
    reforwardBlock: payable.status === "cancelled" ? reforwardBlockFor(payable.payment) : null,
  };
}
