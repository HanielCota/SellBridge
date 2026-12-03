import type { ShipmentPaymentStatus } from "./shipment-payments.ts";

/**
 * The 4% check: for each paid parcel, whether SellBridge's share really reached its Asaas wallet.
 * The truth is the split Asaas lists as received by SellBridge's wallet; the parcel's
 * `platformFeeCents` is what was expected. Sandbox test on 03/12/2026: a charge the supplier
 * confirmed as cash, or refunded, keeps a CANCELLED split with the reason; a paid card waits in
 * AWAITING_CREDIT until Asaas credits it.
 */

/** What became of SellBridge's share of one paid parcel. */
export const PLATFORM_FEE_VERDICTS = [
  "received",
  "awaiting",
  "no_fee",
  "returned",
  "missing",
  "lower",
  "cash",
  "cancelled",
  "blocked",
  "refunded_unrecorded",
  "unknown",
] as const;
export type PlatformFeeVerdict = (typeof PLATFORM_FEE_VERDICTS)[number];

/** Verdicts the team must look at: each one goes to the Problemas page once. */
export const PLATFORM_FEE_PROBLEM_VERDICTS = [
  "missing",
  "lower",
  "cash",
  "cancelled",
  "blocked",
  "refunded_unrecorded",
  "unknown",
] as const satisfies readonly PlatformFeeVerdict[];

const PROBLEM_VERDICT_SET: ReadonlySet<PlatformFeeVerdict> = new Set(PLATFORM_FEE_PROBLEM_VERDICTS);

export type PlatformFeeProblemVerdict = (typeof PLATFORM_FEE_PROBLEM_VERDICTS)[number];

export function isPlatformFeeProblem(
  verdict: PlatformFeeVerdict,
): verdict is PlatformFeeProblemVerdict {
  return PROBLEM_VERDICT_SET.has(verdict);
}

/** SellBridge's split on one Asaas charge, as Asaas lists it for SellBridge's wallet. */
export interface ReceivedFeeSplit {
  /** Asaas's split status, kept as text: the docs list different sets in different pages. */
  readonly status: string;
  readonly cancellationReason: string | null;
  /** What the split carries, in cents. */
  readonly totalValueCents: number;
}

/** The parcel side of the check. */
export interface FeeCheckedPayment {
  readonly status: ShipmentPaymentStatus;
  /** What SellBridge expected, in cents. */
  readonly platformFeeCents: number;
}

const WAITING_STATUSES: ReadonlySet<string> = new Set(["PENDING", "PROCESSING", "AWAITING_CREDIT"]);
const ENDED_STATUSES: ReadonlySet<string> = new Set([
  "CANCELLED",
  "REFUSED",
  "REFUNDED",
  "PROCESSING_REFUND",
]);
const CASH_REASON = "PAYMENT_RECEIVED_IN_CASH";
const REFUND_REASON = "PAYMENT_REFUNDED";

/** The parcel's money went back to the reseller (refund or card dispute). */
function wasGivenBack(payment: FeeCheckedPayment): boolean {
  return payment.status === "refunded" || payment.status === "charged_back";
}

function endedVerdict(payment: FeeCheckedPayment, split: ReceivedFeeSplit): PlatformFeeVerdict {
  if (wasGivenBack(payment)) {
    return "returned";
  }
  const refunded =
    split.cancellationReason === REFUND_REASON ||
    split.status === "REFUNDED" ||
    split.status === "PROCESSING_REFUND";
  return refunded ? "refunded_unrecorded" : "cancelled";
}

function liveVerdict(payment: FeeCheckedPayment, split: ReceivedFeeSplit): PlatformFeeVerdict {
  if (split.totalValueCents < payment.platformFeeCents) {
    return "lower";
  }
  return split.status === "DONE" ? "received" : "awaiting";
}

/**
 * What became of SellBridge's share of one paid parcel.
 *
 * @param split - SellBridge's split on the parcel's charge, or null when Asaas lists none. Only
 *   pass null after reading every split Asaas has: a list cut short would call shares missing.
 */
export function platformFeeVerdictOf(
  payment: FeeCheckedPayment,
  split: ReceivedFeeSplit | null,
): PlatformFeeVerdict {
  if (payment.platformFeeCents === 0) {
    return "no_fee";
  }
  if (split === null) {
    return wasGivenBack(payment) ? "returned" : "missing";
  }
  if (split.cancellationReason === CASH_REASON) {
    return "cash";
  }
  if (split.status === "BLOCKED_BY_VALUE_DIVERGENCE") {
    return "blocked";
  }
  if (ENDED_STATUSES.has(split.status)) {
    return endedVerdict(payment, split);
  }
  if (split.status === "DONE" || WAITING_STATUSES.has(split.status)) {
    return liveVerdict(payment, split);
  }
  return "unknown";
}

/**
 * Parcels of one supplier's month that share a payment status and a verdict, added up. The
 * totals only need these sums: within a verdict every parcel's share is on the same side of its
 * fee (at or above it for received and awaiting, below it for lower).
 */
export interface FeeCheckGroup {
  readonly status: ShipmentPaymentStatus;
  /** Null for parcels the check has not reached yet. */
  readonly verdict: PlatformFeeVerdict | null;
  readonly parcelCount: number;
  readonly amountCents: number;
  readonly platformFeeCents: number;
  /** The splits' values, in cents; 0 when Asaas lists none. */
  readonly receivedFeeCents: number;
  /** Asaas already credited these splits (DONE): a lower share not credited yet is on its way. */
  readonly credited: boolean;
}

/** One supplier's month, in cents. */
export interface FeeCheckTotals {
  /** What resellers paid, without the parcels given back. */
  readonly soldCents: number;
  /** SellBridge's expected share of those parcels. */
  readonly expectedFeeCents: number;
  /** Already in SellBridge's wallet. */
  readonly receivedFeeCents: number;
  /** On its way (card shares arrive about 30 days after the payment). */
  readonly awaitingFeeCents: number;
  /** Expected but neither received nor on its way. */
  readonly missingFeeCents: number;
  readonly problemCount: number;
  readonly uncheckedCount: number;
}

/** What reached or is reaching the wallet: a lower share still arrives, only the rest is missing. */
function arrivedCents(group: FeeCheckGroup): number {
  const arrives =
    group.verdict === "received" || group.verdict === "awaiting" || group.verdict === "lower";
  return arrives ? group.receivedFeeCents : 0;
}

function addGroup(totals: FeeCheckTotals, group: FeeCheckGroup): FeeCheckTotals {
  const counted = !wasGivenBack(group);
  const { verdict } = group;
  const arrived = arrivedCents(group);
  const expected = counted ? group.platformFeeCents : 0;
  const isProblem = verdict !== null && isPlatformFeeProblem(verdict);
  const lower = verdict === "lower";
  const received = verdict === "received" || (lower && group.credited) ? arrived : 0;
  const awaiting = verdict === "awaiting" || (lower && !group.credited) ? arrived : 0;
  const missing = counted && verdict !== null ? Math.max(0, expected - arrived) : 0;
  return {
    soldCents: totals.soldCents + (counted ? group.amountCents : 0),
    expectedFeeCents: totals.expectedFeeCents + expected,
    receivedFeeCents: totals.receivedFeeCents + received,
    awaitingFeeCents: totals.awaitingFeeCents + awaiting,
    missingFeeCents: totals.missingFeeCents + missing,
    problemCount: totals.problemCount + (isProblem ? group.parcelCount : 0),
    uncheckedCount: totals.uncheckedCount + (verdict === null ? group.parcelCount : 0),
  };
}

const EMPTY_TOTALS: FeeCheckTotals = {
  soldCents: 0,
  expectedFeeCents: 0,
  receivedFeeCents: 0,
  awaitingFeeCents: 0,
  missingFeeCents: 0,
  problemCount: 0,
  uncheckedCount: 0,
};

/**
 * A supplier's month: the parcels given back stay out of what was sold and expected, as in the
 * supplier's statement; parcels not checked yet count as neither received nor missing.
 */
export function feeCheckTotalsOf(groups: readonly FeeCheckGroup[]): FeeCheckTotals {
  let totals = EMPTY_TOTALS;
  for (const group of groups) {
    totals = addGroup(totals, group);
  }
  return totals;
}

/** The verdict's name on the admin page, one or two words. */
export const PLATFORM_FEE_VERDICT_LABELS: Readonly<Record<PlatformFeeVerdict, string>> = {
  received: "Recebida",
  awaiting: "A receber",
  no_fee: "Sem taxa",
  returned: "Devolvida",
  missing: "Não chegou",
  lower: "Chegou menos",
  cash: "Recebida em dinheiro",
  cancelled: "Repasse cancelado",
  blocked: "Repasse travado",
  refunded_unrecorded: "Devolvida só no Asaas",
  unknown: "Situação desconhecida",
};

/** What happened and what to do, for each verdict the team must look at. */
export const PLATFORM_FEE_PROBLEM_TEXTS: Readonly<Record<PlatformFeeProblemVerdict, string>> = {
  missing:
    "O pagamento foi confirmado, mas o Asaas não mostra os 4% indo para o SellBridge. Abra a cobrança no Asaas do fornecedor e confira a divisão.",
  lower:
    "Chegou menos que os 4% combinados. Abra a cobrança no Asaas e confira o valor da divisão.",
  cash: "O fornecedor marcou a cobrança como recebida em dinheiro no Asaas, e isso cancelou os 4%. Fale com o fornecedor e cobre a taxa.",
  cancelled:
    "O Asaas cancelou os 4% com a venda ainda paga. Abra a cobrança no Asaas e veja o motivo.",
  blocked:
    "O Asaas travou os 4% por diferença de valor. Corrija em até 2 dias úteis, senão o Asaas cancela o repasse.",
  refunded_unrecorded:
    "O Asaas devolveu o pagamento, mas o SellBridge ainda trata a venda como paga. Confira a devolução no Asaas.",
  unknown:
    "O Asaas mostra uma situação dos 4% que o SellBridge não conhece. Abra a cobrança no Asaas e confira.",
};
